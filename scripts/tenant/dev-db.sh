#!/usr/bin/env bash
# Disposable local MySQL helper for the multi-tenant work.
#
# It talks ONLY to 127.0.0.1:3399 (the throwaway mysqld the integration suite already requires) and refuses anything else.
# `.env` and `.env.local` point DATABASE_URL at PRODUCTION, so this script never reads them: the URL is fixed below.
#
# Why this exists: `prisma migrate deploy` cannot build this schema from scratch. Prisma sorts migration folders as TEXT,
# so `10_whatsapp_campaigns` runs before `5_outreach_campaigns` and fails on a missing table. Production was built with
# `db push` plus scripts/apply-v2-migration.js, which applies the folders in numeric order. This helper does the same, locally.
#
#   scripts/tenant/dev-db.sh reset      drop and recreate runvax_mt, then apply every migration in numeric order
#   scripts/tenant/dev-db.sh apply N    apply only migration folder N_* (for testing one new migration on top of the rest)
#   scripts/tenant/dev-db.sh down N     run N_*/down.sql (the manual rollback), if the folder has one
#   scripts/tenant/dev-db.sh drift      show differences between the migrated database and prisma/schema.prisma (exit 2 = drift)
#   scripts/tenant/dev-db.sh url        print the URL tests should use
set -euo pipefail
cd "$(dirname "$0")/../.."

HOST=127.0.0.1; PORT=3399; DB=runvax_mt
URL="mysql://root@${HOST}:${PORT}/${DB}"
m() { mysql -u root -h "$HOST" -P "$PORT" "$@"; }

if ! m -N -e "SELECT 1" >/dev/null 2>&1; then
  echo "No throwaway MySQL on ${HOST}:${PORT}. Start one first (see docs/multitenant/phase-0-report.md, 'Local database')." >&2
  exit 1
fi
# Never operate on a server that has databases that look like RUNVAX production data.
if m -N -e "SELECT schema_name FROM information_schema.schemata" | grep -qE '^(prospectai|runvax|runvax_prod|production)$'; then
  echo "Refusing: this server has a database that looks like real data." >&2; exit 1
fi

folders() { ls prisma/migrations | grep -E '^[0-9]+_' | sort -n; }
apply_one() { echo "  applying $1"; m "$DB" < "prisma/migrations/$1/migration.sql"; }

case "${1:-}" in
  reset)
    m -e "DROP DATABASE IF EXISTS ${DB}; CREATE DATABASE ${DB} CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci"
    for d in $(folders); do apply_one "$d"; done
    echo "ok: $(m -N -e "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema='${DB}'") tables" ;;
  apply)
    d=$(folders | grep -E "^${2:?folder number}_" | head -1); [ -n "$d" ] || { echo "no such migration" >&2; exit 1; }
    apply_one "$d" ;;
  down)
    d=$(folders | grep -E "^${2:?folder number}_" | head -1); [ -n "$d" ] || { echo "no such migration" >&2; exit 1; }
    [ -f "prisma/migrations/$d/down.sql" ] || { echo "$d has no down.sql" >&2; exit 1; }
    echo "  rolling back $d"; m "$DB" < "prisma/migrations/$d/down.sql" ;;
  drift)
    DATABASE_URL="$URL" npx prisma migrate diff --from-url "$URL" --to-schema-datamodel prisma/schema.prisma --exit-code ;;
  url) echo "$URL" ;;
  *) sed -n '2,17p' "$0"; exit 1 ;;
esac
