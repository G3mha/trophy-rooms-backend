#!/usr/bin/env bash
# Rebuild the catalog into one database: every import step in order, each a
# dry run unless --apply. docs/catalog-rebuild.md is the runbook.
#
# Usage: scripts/rebuild-catalog.sh <database-url> [--apply] [--platforms a,b] [--skip-restore] [--keep-going]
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
# 127.0.0.1 or localhost on port 5499 (scripts/local-db.sh) is local; any other
# URL is refused unless DB_BACKUP names the backup ~/.claude/bin/db-backup made
# of it. A URL with a host query parameter is always refused, since that
# parameter, not the URL's host, picks the server.
set -euo pipefail
cd "$(dirname "$0")/.."

usage() {
  sed -n '5p' "$0" | sed 's/^# //' >&2
  exit 2
}

URL="${1:-}"
[[ "$URL" == postgres* ]] || usage
shift

read -r HOST PORT HOST_PARAM < <(node -e 'const u = new URL(process.argv[1]); console.log(u.hostname, u.port || "-", u.searchParams.has("host"))' "$URL")
if [ "$HOST_PARAM" != false ]; then
  echo "Refusing: the URL has a host query parameter, which overrides its host. Give the host in the URL itself." >&2
  exit 1
fi
if [ "$PORT" != 5499 ] || { [ "$HOST" != 127.0.0.1 ] && [ "$HOST" != localhost ]; }; then
  if [ -z "${DB_BACKUP:-}" ] || [ ! -f "$DB_BACKUP" ]; then
    echo "Refusing: $HOST:$PORT isn't the local database (127.0.0.1 or localhost, port 5499). Back it up with ~/.claude/bin/db-backup and rerun with DB_BACKUP=<the dump it printed>." >&2
    exit 1
  fi
  echo "Database on $HOST:$PORT, backup $DB_BACKUP"
fi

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

step 01-seed-platforms env DATABASE_URL="$URL" DIRECT_URL="$URL" npx tsx scripts/seed-platforms.ts $APPLY
step 02-launch-dates env DATABASE_URL="$URL" DIRECT_URL="$URL" npx tsx scripts/import-platform-release-dates.ts $APPLY
step 03-platform-games env DATABASE_URL="$URL" DIRECT_URL="$URL" npx tsx scripts/import-platform-games.ts ${PLATFORM_ARGS[@]+"${PLATFORM_ARGS[@]}"} --plan-out "$RUN/platform-games-plan.csv" $APPLY
step 04-game-relations env DATABASE_URL="$URL" DIRECT_URL="$URL" npx tsx scripts/import-game-relations.ts --extras-out "$RUN/extras.csv" $APPLY
step 05-curated-catalog env DATABASE_URL="$URL" DIRECT_URL="$URL" npx tsx scripts/apply-curated-catalog.ts --switch2-plan "$RUN/platform-games-plan.csv" --switch2-review-out "$RUN/switch-2-editions-to-review.csv" $APPLY
# The second run lists every extra, the curated Games' too, so it rewrites the CSV
step 06-game-relations-again env DATABASE_URL="$URL" DIRECT_URL="$URL" npx tsx scripts/import-game-relations.ts --extras-out "$RUN/extras.csv" $APPLY
step 07-achievement-lists env DATABASE_URL="$URL" DIRECT_URL="$URL" npx tsx scripts/import-achievement-lists.ts $APPLY
step 08-retroachievements-lists env DATABASE_URL="$URL" DIRECT_URL="$URL" npx tsx scripts/import-retroachievements-lists.ts $APPLY

if $SKIP_RESTORE; then
  echo "Skipped 09-restore (--skip-restore)" | tee -a "$SUMMARY"
elif [ -n "$FAILED" ]; then
  echo "Skipped 09-restore: it needs the whole catalog, and$FAILED reported unmatched entries" | tee -a "$SUMMARY"
elif [ ! -s "$OWNER_FILE" ]; then
  echo "Skipped 09-restore: no owner id in $OWNER_FILE (one line, the owner's Supabase user id)" | tee -a "$SUMMARY"
else
  step 09-restore env DATABASE_URL="$URL" DIRECT_URL="$URL" npx tsx scripts/restore-from-app-cache.ts --owner-file "$OWNER_FILE" $APPLY
fi

if [ -n "$FAILED" ]; then
  echo "Done, with unmatched entries in:$FAILED" | tee -a "$SUMMARY"
  exit 1
fi
echo "Done" | tee -a "$SUMMARY"
