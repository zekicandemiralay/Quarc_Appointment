#!/usr/bin/env bash
# ============================================================
#  Quarc Appointment — Data Restore
#  Run on the target server from the Quarc_Appointment directory:
#    bash restore.sh ./backup_20260101_120000
#
#  Devices notice the restored database (its "epoch" differs from what they
#  synced with) and download everything again; nothing to do on them.
# ============================================================
set -e

BACKUP_DIR="$1"
if [ -z "$BACKUP_DIR" ] || [ ! -f "$BACKUP_DIR/appointment.db" ] || [ ! -f "$BACKUP_DIR/.env" ]; then
  echo "Usage: bash restore.sh <backup-dir>   (must contain appointment.db and .env)"
  exit 1
fi

echo "Restoring from $BACKUP_DIR ..."
cp "$BACKUP_DIR/.env" .env

echo "  · Creating the data volume ..."
docker compose up -d backend
sleep 3
docker compose stop backend

BACKEND=$(docker compose ps -aq backend)
docker cp "$BACKUP_DIR/appointment.db" "$BACKEND:/app/data/appointment.db"
# Stale WAL files from the empty database must not be replayed over the copy.
docker run --rm --volumes-from "$BACKEND" alpine sh -c 'rm -f /app/data/appointment.db-wal /app/data/appointment.db-shm' || true

echo "  · Starting everything ..."
docker compose up -d --build

echo ""
echo "Restore complete. Check: bash check.sh"
