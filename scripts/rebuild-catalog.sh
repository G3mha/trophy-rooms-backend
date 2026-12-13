#!/usr/bin/env bash
# Rebuild the catalog into one database: every import step in order, each a
# dry run unless --apply. docs/catalog-rebuild.md is the runbook.
#
# Usage: scripts/rebuild-catalog.sh <local-database-url> | --env-file <path> <VAR>  [--apply] [--platforms a,b] [--skip-restore] [--keep-going]
#
#   --platforms     import only these platform slugs (a smoke run). It implies
#                   --keep-going, since most curated entries and lists name
#                   games on other platforms.
#   --skip-restore  don't restore the owner's data (it needs the full catalog).
#   --keep-going    go on past a step that only reports unmatched entries or
#                   missing games. The restore never runs after a failed step.
#
# Each step's output goes to .rebuild/<UTC time>/NN-step.log, with the
# platform-games plan, the Switch 2 review CSV and the extras CSV next to it.
# Game relations runs twice: again after the curated data, so the Games it
# creates get their editions, remakes and DLC in the same run.
# It stops at the first step that exits non-zero and names it. Only
# 127.0.0.1 or localhost on port 5499 (scripts/local-db.sh) is local, and only
# a local database can be given as a URL. Any other is given as --env-file
# <path> <VAR>, read the way ~/.claude/bin/db-backup reads it, so the URL and
# its password stay out of the command line. It's refused unless DB_BACKUP
# names a dump that passes the db-guard hook's test: under ~/Backups/databases,
# verified by db-backup (its <dump>.json), and less than an hour old. A URL with
# a host query parameter is always refused, since that parameter, not the
# URL's host, picks the server.
set -euo pipefail
cd "$(dirname "$0")/.."

usage() {
  sed -n '5p' "$0" | sed 's/^# //' >&2
  exit 2
}
refuse() {
  echo "Refusing: $1" >&2
  exit 1
}

# db-guard's fresh_backup (~/.claude/hooks/db-guard.py): the dump's real path is under ~/Backups/databases, the
# <dump>.json db-backup writes next to it says verified, and the dump is less than an hour old
fresh_backup() {
  DUMP="${1/#\~/$HOME}" ROOT="$HOME/Backups/databases" node -e '
    const fs = require("fs");
    try {
      const dump = fs.realpathSync(process.env.DUMP);
      const root = fs.realpathSync(process.env.ROOT) + "/";
      const verified = JSON.parse(fs.readFileSync(dump + ".json", "utf8")).verified === true;
      process.exit(dump.startsWith(root) && verified && Date.now() - fs.statSync(dump).mtimeMs < 3600000 ? 0 : 1);
    } catch {
      process.exit(1);
    }
  '
}

ENV_FILE=""
VAR=""
if [ "${1:-}" = --env-file ]; then
  ENV_FILE="${2:-}"
  VAR="${3:-}"
  [[ -f "$ENV_FILE" && "$VAR" =~ ^[A-Za-z_][A-Za-z0-9_]*$ ]] || usage
  shift 3
  # db-backup's read_env_var: the first `[export ]VAR=value` line, trimmed, one pair of matching quotes dropped
  URL=$(ENV_FILE="$ENV_FILE" VAR="$VAR" node -e '
    const pattern = new RegExp("^\\s*(?:export\\s+)?" + process.env.VAR + "\\s*=\\s*(.*)$");
    const line = require("fs").readFileSync(process.env.ENV_FILE, "utf8").split("\n").find((row) => pattern.test(row));
    if (line === undefined) process.exit(1);
    let value = pattern.exec(line)[1].trim();
    if (value.length >= 2 && value[0] === value.at(-1) && "\x27\"".includes(value[0])) value = value.slice(1, -1);
    console.log(value);
  ') || refuse "$VAR isn't in $ENV_FILE."
  [[ "$URL" == postgres* ]] || refuse "$VAR in $ENV_FILE isn't a postgres URL."
else
  URL="${1:-}"
  [[ "$URL" == postgres* ]] || usage
  shift
fi

read -r HOST PORT HOST_PARAM < <(URL="$URL" node -e 'const u = new URL(process.env.URL); console.log(u.hostname, u.port || "-", u.searchParams.has("host"))')
[ "$HOST_PARAM" = false ] || refuse "the URL has a host query parameter, which overrides its host. Give the host in the URL itself."
if [ "$PORT" != 5499 ] || { [ "$HOST" != 127.0.0.1 ] && [ "$HOST" != localhost ]; }; then
  [ -n "$ENV_FILE" ] || refuse "$HOST:$PORT isn't the local database (127.0.0.1 or localhost, port 5499). Give its URL as --env-file <path> <VAR>, so it stays off the command line."
  fresh_backup "${DB_BACKUP:-}" ||
    refuse "$HOST:$PORT isn't the local database (127.0.0.1 or localhost, port 5499). Back it up with ~/.claude/bin/db-backup $ENV_FILE $VAR and rerun within the hour with DB_BACKUP=<the dump it printed>."
  echo "Database on $HOST:$PORT, backup $DB_BACKUP"
fi
# The steps get the URL from the environment, never as an argument
export DATABASE_URL="$URL" DIRECT_URL="$URL"

APPLY=""
PLATFORMS=""
SKIP_RESTORE=false
KEEP_GOING=false
while [ $# -gt 0 ]; do
  case "$1" in
    --apply) APPLY=--apply ;;
    --platforms) PLATFORMS="${2:-}"; [ -n "$PLATFORMS" ] || usage; KEEP_GOING=true; shift ;;
    --skip-restore) SKIP_RESTORE=true ;;
    --keep-going) KEEP_GOING=true ;;
    *) usage ;;
  esac
  shift
done

RUN=".rebuild/$(date -u +%Y%m%dT%H%M%SZ)"
mkdir -p "$RUN"
PLATFORM_ARGS=()
for slug in ${PLATFORMS//,/ }; do PLATFORM_ARGS+=(--platform "$slug"); done
OWNER_FILE=../recovery-2026-12-09/owner-id.txt
SUMMARY="$RUN/summary.txt"
echo "Run ${APPLY:-(dry run)} into $RUN${PLATFORMS:+, platforms $PLATFORMS}" | tee "$SUMMARY"

FAILED=""
# step <NN-name> <command...>: runs it into its log; on a non-zero exit, stops the run unless the
# step only reported unmatched entries (its closing line, below) and --keep-going is on
step() {
  local name=$1 log="$RUN/$1.log" start=$SECONDS rc=0
  shift
  echo "[$(date -u +%H:%M:%S)] $name" | tee -a "$SUMMARY"
  "$@" >"$log" 2>&1 || rc=$?
  echo "  exit $rc after $((SECONDS - start)) s, log $log" | tee -a "$SUMMARY"
  [ $rc -eq 0 ] && return 0
  # apply-curated-catalog, import-achievement-lists and import-retroachievements-lists end with this line when that's all
  if $KEEP_GOING && grep -q "fix the data or the catalog and rerun" "$log"; then
    FAILED="$FAILED $name"
    echo "  unmatched entries only; going on (--keep-going)" | tee -a "$SUMMARY"
    return 0
  fi
  echo "Stopped: step $name failed (exit $rc). See $log" | tee -a "$SUMMARY"
  exit $rc
}

step 01-seed-platforms npx tsx scripts/seed-platforms.ts $APPLY
step 02-launch-dates npx tsx scripts/import-platform-release-dates.ts $APPLY
step 03-platform-games npx tsx scripts/import-platform-games.ts ${PLATFORM_ARGS[@]+"${PLATFORM_ARGS[@]}"} --plan-out "$RUN/platform-games-plan.csv" $APPLY
step 04-game-relations npx tsx scripts/import-game-relations.ts --extras-out "$RUN/extras.csv" $APPLY
step 05-curated-catalog npx tsx scripts/apply-curated-catalog.ts --switch2-plan "$RUN/platform-games-plan.csv" --switch2-review-out "$RUN/switch-2-editions-to-review.csv" $APPLY
# The second run lists every extra, the curated Games' too, so it rewrites the CSV
step 06-game-relations-again npx tsx scripts/import-game-relations.ts --extras-out "$RUN/extras.csv" $APPLY
step 07-achievement-lists npx tsx scripts/import-achievement-lists.ts $APPLY
step 08-retroachievements-lists npx tsx scripts/import-retroachievements-lists.ts $APPLY

if $SKIP_RESTORE; then
  echo "Skipped 09-restore (--skip-restore)" | tee -a "$SUMMARY"
elif [ -n "$FAILED" ]; then
  echo "Skipped 09-restore: it needs the whole catalog, and$FAILED reported unmatched entries" | tee -a "$SUMMARY"
elif [ ! -s "$OWNER_FILE" ]; then
  echo "Skipped 09-restore: no owner id in $OWNER_FILE (one line, the owner's Supabase user id)" | tee -a "$SUMMARY"
else
  step 09-restore npx tsx scripts/restore-from-app-cache.ts --owner-file "$OWNER_FILE" $APPLY
fi
# Console sync matches titles named after a port or edition by these names, so every Release needs them
step 10-release-search-names npx tsx scripts/import-release-search-names.ts $APPLY

if [ -n "$FAILED" ]; then
  echo "Done, with unmatched entries in:$FAILED" | tee -a "$SUMMARY"
  exit 1
fi
echo "Done" | tee -a "$SUMMARY"
