# Visibility Agent: Content Studio, content API and webhooks. Release notes

Branch `release/visibility-content`, cut from `main` (aab525d). **Nothing here has been pushed, deployed or applied to production.** Every step under "Going live" needs explicit approval.

## What ships

- **Central content library** per organization (`BlogPost`, categories, tags), with a lifecycle: researching, generating, draft, in review, approved, scheduled, published, failed, archived.
- **Public, read-only content API** `/api/v1/content/*`, authenticated by a per-organization API key (hashed at rest, scoped, expirable, revocable). See `/developers/api`.
- **Publishing modes** (manual, scheduled, autopilot with a weekly cap and a quality gate), set by admins and owners only.
- **Research and writing pipeline** on the existing AI engine: topics, quality check, automatic one-pass revision, background jobs with retries.
- **Website check and keywords**: a resumable, polite crawl of the organization's own site, issue tracking with stable fingerprints, keyword coverage. No search volume or competition numbers are shown, because none are measured.
- **Signed webhooks** (`post.published`, `post.updated`, `post.unpublished`), retries, rotation, delivery log. See `/developers/webhooks`.
- **Content Studio** at `/client-acquisition/visibility/studio` (Articles, Performance, Topics, Website check, Keywords, Publishing & connect). Performance uses RUNVAX's own records only.
- **API keys page** at `/settings/api-keys`.

## Migrations (additive only), in this order

| # | Directory | Effect |
|---|---|---|
| 1 | `46_visibility_content_api` | 7 new tables (library, keys, request log) |
| 2 | `47_visibility_content_pipeline` | 2 new tables (topics, jobs) |
| 3 | `48_visibility_seo_keywords` | 4 new tables (site checks, keywords) |
| 4 | `50_visibility_webhooks` | 2 new tables |
| 5 | `51_api_key_scopes` | 2 nullable columns on `ContentApiKey` (`scopes`, `expiresAt`) |

The numbers have gaps on purpose: 49 and 50 are used by other work (`49_org_email_credits`, `50_lead_lists`) that is not in this branch. The apply script lists entries explicitly, so gaps do not matter. If both branches reach production, they touch different tables.

Verified locally on a disposable MySQL: starting from `main`'s schema, applying the five files in order gives a database identical to this branch's `schema.prisma` (`prisma migrate diff` reports no difference). Each directory has a manual `down.sql`; applying all five and then the five rollbacks in reverse order returns the database to `main`'s schema exactly. Rollbacks delete the new tables' data, so use them only before real content exists, or after exporting it.

Apply with `scripts/apply-v2-migration.js` (entries are registered). It checks what already exists and skips it. Read `docs/database-migrations.md` first: `.env` points at production.

## Needs no new environment variables

Webhook secrets are sealed with `NEXTAUTH_SECRET`, which must already be set. Article writing uses the existing AI provider keys; without one, no article is written (nothing is faked).

## Cron

`/api/cron/run-agents` (already scheduled, daily) now also promotes due scheduled articles, runs the autopilot sweep, delivers due webhooks, and drains the job queue. `/api/cron/publish-content` does the publishing and webhook delivery part alone and is **not** in `vercel.json`: every existing cron is daily, and a plan that only allows daily crons cannot run it more often. Scheduled articles still go live exactly on time, because every API read promotes due ones. Webhook retries wait for the next run or the next publish. If the plan allows it, schedule `publish-content` every 5 to 15 minutes.

## Parts that come from other work in progress

These files were written in another session and are copied here unchanged, because this feature depends on them. They match that work as it stands today, so merging both is clean unless one side edits them again:

- `src/lib/api/scopes.ts` and `tests/api/scopes.test.ts` (key scopes)
- `src/components/settings/ApiKeysPanel.tsx` and `ui.ts`
- `src/app/developers/api/page.tsx` (the read-API docs)
- `src/lib/org/roles.ts`: the `apikey.*` and `webhook.manage` actions. The `domain.*` and `dns.manage` actions are left out.

`src/app/settings/api-keys/page.tsx` is new here. It lets this branch stand alone. When the full Settings area (`src/app/settings/[section]`) ships, delete this file so the shared page serves that address.

Deliberately **not** included: domains and DNS, prospecting and lead lists, organization email credits, the Settings shell and the sidebar link, and the `.next-ui` tsconfig entry.

## Checks run (all local)

- `tsc` clean against this branch's own generated Prisma client.
- Unit suite: 172 files, 2,122 tests pass.
- Integration suite on the migrated database: 723 of 724 pass. The one failure was `crm-gcal`, a known load-sensitive test; it passes alone (13 of 13).
- Browser check of Content Studio and the docs pages, on the local sample database.
- Not done: any run with a real AI model (all AI paths use fakes), any run against production, any run of the migrations against production.

## Going live (each needs approval)

1. Back up the production database (`scripts/backup-db.sh` reads `.env.local`, which is production).
2. Apply migrations 1 to 5 above, in order. Check with `scripts/apply-v2-migration.js` output.
3. Merge and deploy. The public repo deploys the live site.
4. Smoke test with a throwaway organization: make a key, publish one article, `curl` it with the key, confirm a revoked key returns 401, send a webhook test to a service you control.
5. Decide on the `publish-content` cron.

Rollback: revert the deploy first (the app tolerates the tables being present). Drop the tables with the `down.sql` files, in reverse order, only if needed.
