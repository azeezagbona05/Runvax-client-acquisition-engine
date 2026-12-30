#!/bin/sh
# Proves a backup can be restored, without going near production: loads it into a throwaway local database,
# counts what came back, and drops it again.   ./scripts/restore-drill.sh ~/runvax-backups/<file>.sql.gz
# Needs a local MySQL on 127.0.0.1:${DRILL_PORT:-3399} (sh scripts/local/dev.sh --db-only leaves the data folder ready).
set -eu
FILE="${1:?usage: restore-drill.sh <backup.sql.gz[.enc]>}"
m() { mysql --no-defaults -uroot -h127.0.0.1 -P"${DRILL_PORT:-3399}" "$@"; }
DB="restore_drill_$$"
m -e "CREATE DATABASE $DB CHARACTER SET utf8mb4"
trap 'm -e "DROP DATABASE IF EXISTS $DB"' EXIT
case "$FILE" in
  *.enc) openssl enc -d -aes-256-cbc -pbkdf2 -pass env:BACKUP_PASSPHRASE -in "$FILE" | gunzip -c | m "$DB" ;;
  *) gunzip -c "$FILE" | m "$DB" ;;
esac
m -N "$DB" -e "SELECT 'tables', COUNT(*) FROM information_schema.tables WHERE table_schema='$DB'; SELECT 'users', COUNT(*) FROM User; SELECT 'organizations', COUNT(*) FROM Organization;"
echo "restore drill passed"
