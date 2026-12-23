#!/bin/sh
# Runs a SECOND local copy of the app (port 3001) on the throwaway sample database, for testing Telegram Bot Studio with a real bot.
#   sh scripts/local/telegram-test.sh https://<your-tunnel-host>
# Your other `npm run dev` (port 3000) is left alone. Email, AI and payment keys are blanked. Never uses .env's DATABASE_URL (production).
set -e
cd "$(dirname "$0")/../.."
BASE="${1:?Usage: sh scripts/local/telegram-test.sh https://<tunnel-host>}"
case "$BASE" in https://*) ;; *) echo "The tunnel address must start with https://"; exit 1;; esac
PORT=3399
mysqladmin --no-defaults -uroot -h127.0.0.1 -P$PORT ping >/dev/null 2>&1 || { echo "The local database is not running. Run: sh scripts/local/dev.sh --db-only"; exit 1; }
export DATABASE_URL="mysql://root@127.0.0.1:$PORT/runvax_local" CRM_CORE=1 NEXTAUTH_SECRET=local-only-secret NEXTAUTH_URL=http://localhost:3001 NEXT_DIST_DIR=.next-tglocal TELEGRAM_WEBHOOK_BASE="${BASE%/}"
for k in SMTP_HOST SMTP_USER SMTP_PASS SMTP_FROM RESEND_API_KEY OPENAI_API_KEY GEMINI_API_KEY GROQ_API_KEY APOLLO_API_KEY BRAVE_SEARCH_KEY GOOGLE_PLACES_API_KEY GOOGLE_CSE_KEY PAGESPEED_API_KEY PAYSTACK_SECRET_KEY PAYSTACK_PUBLIC_KEY SNOV_CLIENT_ID SNOV_CLIENT_SECRET VERCEL_OIDC_TOKEN; do export "$k="; done
npx prisma db push --skip-generate --accept-data-loss >/dev/null
node scripts/local/seed.cjs >/dev/null
echo "Sign in at http://localhost:3001 with  demo@runvax.test  /  local-demo-1234"
exec npx next dev -p 3001
