#!/bin/sh
# Runs a SECOND local copy of the app (port 3002) on the throwaway sample database with the FAKE Meta, to try the WhatsApp page without a Meta app.
#   sh scripts/local/whatsapp-test.sh
# Your other `npm run dev` (port 3000) is left alone. Never uses .env's DATABASE_URL (production). Email, AI and payment keys are blanked.
set -e
cd "$(dirname "$0")/../.."
PORT=3399
mysqladmin --no-defaults -uroot -h127.0.0.1 -P$PORT ping >/dev/null 2>&1 || { echo "The local database is not running. Run: sh scripts/local/dev.sh --db-only"; exit 1; }
export DATABASE_URL="mysql://root@127.0.0.1:$PORT/runvax_local" CRM_CORE=1 NEXTAUTH_SECRET=local-only-secret NEXTAUTH_URL=http://localhost:3002 NEXT_DIST_DIR=.next-walocal
export WHATSAPP_STUDIO=1 WHATSAPP_FAKE_META=1 META_APP_ID=1234567890 META_APP_SECRET=local_dummy_secret META_GRAPH_VERSION=v21.0 META_EMBEDDED_SIGNUP_CONFIG_ID=999000111 META_WEBHOOK_VERIFY_TOKEN=local-verify
for k in SMTP_HOST SMTP_USER SMTP_PASS SMTP_FROM RESEND_API_KEY OPENAI_API_KEY GEMINI_API_KEY GROQ_API_KEY APOLLO_API_KEY BRAVE_SEARCH_KEY GOOGLE_PLACES_API_KEY GOOGLE_CSE_KEY PAGESPEED_API_KEY PAYSTACK_SECRET_KEY PAYSTACK_PUBLIC_KEY SNOV_CLIENT_ID SNOV_CLIENT_SECRET VERCEL_OIDC_TOKEN; do export "$k="; done
npx prisma db push --skip-generate --accept-data-loss >/dev/null
node scripts/local/seed.cjs >/dev/null
echo "Sign in at http://localhost:3002 with  demo@runvax.test  /  local-demo-1234"
exec npx next dev -p 3002
