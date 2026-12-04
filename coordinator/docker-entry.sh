#!/bin/sh
# Container entry: prepares the data volume, then runs the app as the unprivileged "node" user.
# Hosted volumes (Fly.io, Railway) are often mounted root-owned, so ownership is fixed here.
#
# Moving an existing database to this server: upload it as <data dir>/incoming.db
# (for example with `fly ssh sftp shell`, then `put coordinator.db /data/incoming.db`) and
# restart. The current database is kept as a timestamped backup next to it.
set -e
DATA_DIR=$(dirname "$HL_DB")
mkdir -p "$DATA_DIR"
if [ -f "$DATA_DIR/incoming.db" ]; then
  if [ -f "$HL_DB" ]; then cp "$HL_DB" "$HL_DB.before-import-$(date +%Y%m%d%H%M%S)"; fi
  rm -f "$HL_DB-wal" "$HL_DB-shm"
  cp "$DATA_DIR/incoming.db" "$HL_DB"
  rm "$DATA_DIR/incoming.db"
  echo "imported $DATA_DIR/incoming.db into $HL_DB"
fi
if [ "$(id -u)" = "0" ]; then
  chown -R node:node "$DATA_DIR"
  exec setpriv --reuid=node --regid=node --init-groups "$@"
fi
exec "$@"
