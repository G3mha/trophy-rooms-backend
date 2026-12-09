#!/usr/bin/env bash
# Local Postgres for developing the catalog model. trophy_dev is the app's
# database (.env); verify scripts empty trophy_test, so imports into trophy_dev
# survive them.
# Usage: scripts/local-db.sh init|start|stop|reset [database, default trophy_test]
set -euo pipefail

PGBIN=/opt/homebrew/opt/postgresql@14/bin
DATA=/Users/enriccogemha/Developer/trophy-rooms/.localdb
PORT=5499
DATABASES="trophy_dev trophy_test"

start() {
  "$PGBIN/pg_ctl" -D "$DATA" -o "-p $PORT -h 127.0.0.1 -k /tmp" -l "$DATA/server.log" -w start >/dev/null
}

case "${1:-}" in
  init)
    # Safe to rerun: creates only what's missing
    [ -d "$DATA" ] || "$PGBIN/initdb" -D "$DATA" -U postgres --auth=trust >/dev/null
    running=true
    "$PGBIN/pg_ctl" -D "$DATA" status >/dev/null 2>&1 || { running=false; start; }
    for db in $DATABASES; do
      exists=$("$PGBIN/psql" -h 127.0.0.1 -p $PORT -U postgres -d postgres -Atc "SELECT 1 FROM pg_database WHERE datname = '$db'")
      [ "$exists" = 1 ] || { "$PGBIN/createdb" -h 127.0.0.1 -p $PORT -U postgres "$db"; echo "created $db"; }
    done
    $running || "$PGBIN/pg_ctl" -D "$DATA" -w stop >/dev/null
    echo "initialised $DATA with $DATABASES"
    ;;
  start)
    "$PGBIN/pg_ctl" -D "$DATA" status >/dev/null 2>&1 && { echo "already running"; exit 0; }
    start
    echo "running on 127.0.0.1:$PORT"
    ;;
  stop)
    "$PGBIN/pg_ctl" -D "$DATA" -w stop
    ;;
  reset)
    DB="${2:-trophy_test}"
    # A bare database name on the local server, nothing that could point elsewhere
    [[ "$DB" =~ ^[a-z0-9_]+$ ]] || { echo "refusing: '$DB' is not a plain database name" >&2; exit 1; }
    URL="postgresql://postgres@127.0.0.1:$PORT/$DB"
    case "$URL" in
      postgresql://postgres@127.0.0.1:*) ;;
      *) echo "refusing: target is not on 127.0.0.1" >&2; exit 1 ;;
    esac
    "$PGBIN/dropdb" -h 127.0.0.1 -p $PORT -U postgres --if-exists "$DB"
    "$PGBIN/createdb" -h 127.0.0.1 -p $PORT -U postgres "$DB"
    echo "reset $DB on 127.0.0.1:$PORT"
    ;;
  *)
    echo "usage: $0 init|start|stop|reset [database]" >&2
    exit 1
    ;;
esac
