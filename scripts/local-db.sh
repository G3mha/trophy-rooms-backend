#!/usr/bin/env bash
# Local Postgres for developing the catalog model. Usage: scripts/local-db.sh init|start|stop|reset
set -euo pipefail

PGBIN=/opt/homebrew/opt/postgresql@14/bin
DATA=/Users/enriccogemha/Developer/trophy-rooms/.localdb
PORT=5499
DB=trophy_dev
URL="postgresql://postgres@127.0.0.1:$PORT/$DB"

case "${1:-}" in
  init)
    [ -d "$DATA" ] && { echo "already initialised: $DATA"; exit 0; }
    "$PGBIN/initdb" -D "$DATA" -U postgres --auth=trust >/dev/null
    "$PGBIN/pg_ctl" -D "$DATA" -o "-p $PORT -h 127.0.0.1 -k /tmp" -l "$DATA/server.log" -w start >/dev/null
    "$PGBIN/createdb" -h 127.0.0.1 -p $PORT -U postgres "$DB"
    "$PGBIN/pg_ctl" -D "$DATA" -w stop >/dev/null
    echo "initialised $DATA with database $DB"
    ;;
  start)
    "$PGBIN/pg_ctl" -D "$DATA" status >/dev/null 2>&1 && { echo "already running"; exit 0; }
    "$PGBIN/pg_ctl" -D "$DATA" -o "-p $PORT -h 127.0.0.1 -k /tmp" -l "$DATA/server.log" -w start >/dev/null
    echo "running on 127.0.0.1:$PORT"
    ;;
  stop)
    "$PGBIN/pg_ctl" -D "$DATA" -w stop
    ;;
  reset)
    # Refuse unless the target is the local server.
    case "$URL" in
      *@127.0.0.1:*) ;;
      *) echo "refusing: target is not on 127.0.0.1" >&2; exit 1 ;;
    esac
    "$PGBIN/dropdb" -h 127.0.0.1 -p $PORT -U postgres --if-exists "$DB"
    "$PGBIN/createdb" -h 127.0.0.1 -p $PORT -U postgres "$DB"
    echo "reset $DB on 127.0.0.1:$PORT"
    ;;
  *)
    echo "usage: $0 init|start|stop|reset" >&2
    exit 1
    ;;
esac
