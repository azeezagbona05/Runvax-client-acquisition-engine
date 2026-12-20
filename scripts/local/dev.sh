#!/bin/sh
# Runs the app against a throwaway LOCAL database with sample data. Your .env files are not changed.
#   sh scripts/local/dev.sh              start the database, seed it once, run the app on http://localhost:3000
#   sh scripts/local/dev.sh --db-only    just prepare the database
# Email, AI, search and payment keys are blanked so nothing is sent or charged.
set -e
cd "$(dirname "$0")/../.."
DIR="$HOME/.runvax-local-db"
PORT=3399
export DATABASE_URL="mysql://root@127.0.0.1:$PORT/runvax_local"
export CRM_CORE=1 NEXTAUTH_SECRET=local-only-secret NEXTAUTH_URL=http://localhost:3000
for k in SMTP_HOST SMTP_USER SMTP_PASS SMTP_FROM RESEND_API_KEY OPENAI_API_KEY GEMINI_API_KEY GROQ_API_KEY APOLLO_API_KEY BRAVE_SEARCH_KEY GOOGLE_PLACES_API_KEY GOOGLE_CSE_KEY PAGESPEED_API_KEY PAYSTACK_SECRET_KEY PAYSTACK_PUBLIC_KEY SNOV_CLIENT_ID SNOV_CLIENT_SECRET VERCEL_OIDC_TOKEN; do export "$k="; done

if [ "$1" != "--db-only" ] && lsof -nP -iTCP:3000 -sTCP:LISTEN >/dev/null 2>&1; then
  echo "Port 3000 is in use. Stop your other 'npm run dev' first (Ctrl+C in its terminal)."; exit 1
fi

STARTED=""
if ! mysqladmin --no-defaults -uroot -h127.0.0.1 -P$PORT ping >/dev/null 2>&1; then
  mkdir -p "$DIR"
  [ -d "$DIR/data" ] || mysqld --no-defaults --initialize-insecure --datadir="$DIR/data" --log-error="$DIR/init.log"
  mysqld --no-defaults --datadir="$DIR/data" --port=$PORT --bind-address=127.0.0.1 --socket=/tmp/runvax-local.sock --mysqlx=OFF --pid-file="$DIR/mysqld.pid" --log-error="$DIR/mysqld.log" >/dev/null 2>&1 &
  STARTED=1
  i=0; until mysqladmin --no-defaults -uroot -h127.0.0.1 -P$PORT ping >/dev/null 2>&1; do i=$((i+1)); [ $i -lt 60 ] || { echo "Database did not start. See $DIR/mysqld.log"; exit 1; }; sleep 1; done
fi
# Stop the database on the way out, but only if this run started it.
if [ -n "$STARTED" ]; then trap 'kill "$(cat "$DIR/mysqld.pid")" 2>/dev/null || true' EXIT INT TERM; fi

npx prisma db push --skip-generate >/dev/null
node scripts/local/seed.cjs
[ "$1" = "--db-only" ] && exit 0
npx next dev -p 3000
