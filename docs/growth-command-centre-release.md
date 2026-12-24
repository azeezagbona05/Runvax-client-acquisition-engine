# Release: Growth Command Centre, phases 2 to 5

Branch `release/growth-command-centre`, based on `main` at `061e198`.

## What ships

Admin-only pages under `/growth`:

| Phase | Pages |
|---|---|
| 2 | Traffic, Search, Keywords, Visibility |
| 3 | Content (planning, drafting, publishing by pull request) |
| Organic | Organic traffic on the Traffic pages |
| 4 | Authority, Competitors, Social, Conversion, Health |
| 5 | Leads, Campaigns, Automations, Reports (CSV and Markdown downloads) |

Outside `/growth`, the changes are:

- `prisma/schema.prisma`: new `Growth*` models only.
- `scripts/tenant/route-guards.mjs`: the guard scanner now recognises `adminRoute()`, which calls `requireAdmin()`.
- `scripts/apply-v2-migration.js`: registers migrations 61 to 63.
- `src/lib/nova.ts`: exports `productFacts`.

## Go-live steps, in order

1. **Back up the production database** (`scripts/backup-db.sh`).
2. **Apply the migrations before deploying.** They only create tables. With `.env` pointing at production:

       node scripts/apply-v2-migration.js --only=61,62,63

   It asks for `YES` before each one and skips any already applied.
3. Merge the pull request into `main`. This deploys the live site.
4. Add a daily job on cron-job.org: `GET /api/cron/growth-automations` with the `Authorization: Bearer <CRON_SECRET>` header. Each call runs at most one due automation.
5. Sign in as an admin and open `/growth`.

## Settings

| Variable | Used for | If unset |
|---|---|---|
| `OPENAI_API_KEY` | drafting, AI visibility checks | those actions are unavailable |
| `GITHUB_TOKEN`, `GITHUB_REPO` | publishing content as a pull request | publishing is unavailable |
| `GOOGLE_SERVICE_ACCOUNT_JSON`, `GSC_SITE_URL` | Search Console data | search figures are not shown |
| `GA4_PROPERTY_ID` | Google Analytics data | GA4 figures are not shown |
| `PAGESPEED_API_KEY` | page speed checks | optional |
| `GROWTH_MAX_POSTS_PER_WEEK` | content pull request cap | 3 (maximum 14) |

Automations are off until switched on, with a default budget of 200 AI calls a month.

## Checks run

- `npm run build`: passes. One warning (`unpdf`), not from this work.
- `npx vitest run`: 2351 passed, 3 failed. One failure was the route guard scan, fixed on this branch; the security tests pass since.
- The other 2 failures are in `tests/ui/intro-video.test.tsx`. This branch does not change that test or the component it covers.
- Growth integration tests passed against a local database.
- Migrations 61 to 63 applied by the script to a local copy of the current schema, run twice, with no difference from `schema.prisma` afterwards.

## Not tested

Real calls to OpenAI, GitHub, the Google APIs and PageSpeed, and live competitor and link fetches. Try each once after go-live.

## Rollback

Revert the merge commit and redeploy. The new tables can stay: the previous code does not read them. Switch off or delete the cron-job.org job.
