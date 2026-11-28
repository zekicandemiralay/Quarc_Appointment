#!/usr/bin/env bash
# ============================================================
#  Quarc Appointment — Data Backup
#  Run from the project directory:   bash backup.sh
#
#  Creates ./backup_YYYYMMDD_HHMMSS/ with
#    appointment.db — every account, patient record, appointment, plan, payment
#    .env           — APP_SECRET (keep it: same secret = everyone stays signed in)
#
#  This holds medical information. Store the copy somewhere safe and private.
# ============================================================
set -e

BACKUP_DIR="./backup_$(date +%Y%m%d_%H%M%S)"
mkdir -p "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR"
echo "Backing up to $BACKUP_DIR ..."

BACKEND=$(docker compose ps -q backend)
if [ -z "$BACKEND" ]; then
  echo "ERROR: backend container not running. Start it first: docker compose up -d backend"
  exit 1
fi

# The database runs in WAL mode: fold recent writes into the main file first,
# so the copy is complete on its own.
echo "  · Checkpointing WAL ..."
docker exec "$BACKEND" node -e "require('/app/src/db').getDb().pragma('wal_checkpoint(TRUNCATE)')" 2>/dev/null || true

echo "  · Exporting appointment.db ..."
docker cp "$BACKEND:/app/data/appointment.db" "$BACKUP_DIR/appointment.db"

echo "  · Copying .env ..."
cp .env "$BACKUP_DIR/.env"
chmod 600 "$BACKUP_DIR"/*

echo ""
echo "Backup complete: $BACKUP_DIR ($(du -sh "$BACKUP_DIR/appointment.db" | awk '{print $1}'))"
echo "Move it to a new server with:  scp -r $BACKUP_DIR user@new-server:~/Quarc_Appointment/"
