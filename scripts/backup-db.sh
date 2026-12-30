#!/bin/bash
# Backs up the MySQL database in DATABASE_URL, one table at a time, and verifies the result.
#
#   DATABASE_URL=mysql://user:pass@host:port/db ./scripts/backup-db.sh
#   (without DATABASE_URL it is read from .env.local, then .env)
#
# One connection per table with a time limit and retries: a single whole-database dump has stalled and cut off
# part-way on the shared host. The file is written only if every table completed.
#
# The backup holds customer data: it is readable by you alone. Set BACKUP_PASSPHRASE to encrypt it (do this for
# anything copied off this machine) and BACKUP_UPLOAD to a command that copies the file, given as $1, off-site.
set -euo pipefail
umask 077

PROJECT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BACKUP_DIR="${BACKUP_DIR:-$HOME/runvax-backups}"
KEEP_DAYS="${KEEP_DAYS:-30}"
TABLE_TIMEOUT="${TABLE_TIMEOUT:-300}"

if [ -z "${DATABASE_URL:-}" ]; then
  for f in "$PROJECT_DIR/.env.local" "$PROJECT_DIR/.env"; do
    [ -f "$f" ] || continue
    DATABASE_URL="$(grep -E '^DATABASE_URL=' "$f" | tail -1 | cut -d= -f2- | sed -e 's/^["'"'"']//' -e 's/["'"'"']$//')"
    [ -n "$DATABASE_URL" ] && break
  done
fi
[ -n "${DATABASE_URL:-}" ] || { echo "[backup] DATABASE_URL is not set" >&2; exit 1; }

# Homebrew's MySQL 9 tools cannot log in to this host; prefer the 8.4 client when it is there.
BIN="${MYSQL_BIN:-/opt/homebrew/opt/mysql-client@8.4/bin}"
[ -x "$BIN/mysqldump" ] && PATH="$BIN:$PATH"

url_part() { python3 -I -c 'import sys,urllib.parse as u; p=u.urlsplit(sys.argv[1]); v={"user":p.username,"pass":p.password,"host":p.hostname,"port":p.port or 3306,"db":p.path.lstrip("/")}[sys.argv[2]]; print(u.unquote(str(v or "")))' "$DATABASE_URL" "$1"; }
export MYSQL_PWD="$(url_part pass)"
ARGS=(--host="$(url_part host)" --port="$(url_part port)" --user="$(url_part user)")
DB="$(url_part db)"
DUMP=(mysqldump --no-defaults "${ARGS[@]}" --single-transaction --set-gtid-purged=OFF --no-tablespaces --triggers)
limit() { perl -e 'alarm shift; exec @ARGV' "$TABLE_TIMEOUT" "$@"; } # macOS has no `timeout`

mkdir -p "$BACKUP_DIR"
WORK="$(mktemp -d "$BACKUP_DIR/.work.XXXXXX")"
trap 'rm -rf "$WORK"' EXIT

TABLES="$(mysql --no-defaults "${ARGS[@]}" -N -B -e "SHOW FULL TABLES WHERE Table_type='BASE TABLE'" "$DB" | cut -f1)"
COUNT=$(printf '%s\n' "$TABLES" | grep -c . || true)
[ "$COUNT" -gt 0 ] || { echo "[backup] no tables found in $DB" >&2; exit 1; }
echo "[backup] $(date) — $COUNT tables from $DB"

printf 'SET FOREIGN_KEY_CHECKS=0;\n' > "$WORK/all.sql"
for t in $TABLES; do
  ok=""
  for attempt in 1 2 3; do
    if limit "${DUMP[@]}" "$DB" "$t" > "$WORK/t.sql" 2> "$WORK/err" && tail -1 "$WORK/t.sql" | grep -q 'Dump completed'; then ok=1; break; fi
    echo "[backup] retry $attempt for $t: $(head -c 200 "$WORK/err")" >&2; sleep $((attempt * 3))
  done
  [ -n "$ok" ] || { echo "[backup] FAILED on table $t — no backup written" >&2; exit 1; }
  cat "$WORK/t.sql" >> "$WORK/all.sql"
done
printf 'SET FOREIGN_KEY_CHECKS=1;\n' >> "$WORK/all.sql"
[ "$(grep -c '^CREATE TABLE' "$WORK/all.sql")" -eq "$COUNT" ] || { echo "[backup] table count mismatch — no backup written" >&2; exit 1; }

FILE="$BACKUP_DIR/prospectai_$(date +%Y-%m-%d_%H-%M-%S).sql.gz"
if [ -n "${BACKUP_PASSPHRASE:-}" ]; then
  FILE="$FILE.enc"
  gzip -c "$WORK/all.sql" | openssl enc -aes-256-cbc -pbkdf2 -salt -pass env:BACKUP_PASSPHRASE -out "$FILE"
else
  gzip -c "$WORK/all.sql" > "$FILE"
fi
echo "[backup] $(date) — done: $FILE ($(du -h "$FILE" | cut -f1))"
[ -n "${BACKUP_UPLOAD:-}" ] && { sh -c "$BACKUP_UPLOAD \"\$1\"" upload "$FILE" && echo "[backup] copied off-site"; }
find "$BACKUP_DIR" -maxdepth 1 -name 'prospectai_*.sql.gz*' -mtime "+$KEEP_DAYS" -delete
