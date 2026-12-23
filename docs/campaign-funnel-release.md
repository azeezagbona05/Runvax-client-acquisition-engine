# Campaign funnel: migration and merge runbook

Prepared 2026-12-22 from `feat/multitenant-phase-2a` (tip `0c3c026`) against `origin/main`. Nothing here has been run against production.

## What ships
- Migration `45_campaign_funnel`: one nullable JSON column, `CampaignStudio.funnel`. Additive. Rollback: `down.sql` (forgets which receptionist, sequences and visibility agents were attached to each campaign; nothing else changes).
- Code: funnel library and route, `CampaignFunnel` card on the results page, tagged campaign link on visibility-agent articles (hosted page, RSS, JSON feed, WordPress/webhook push).
- `next.config.mjs` gets `distDir: process.env.NEXT_DIST_DIR || '.next'` (no change unless the variable is set).

## Why the order matters
The generated Prisma client reads every column of a model that is queried without `select`. Once this code is live, any `CampaignStudio` query would fail on a database without `funnel`. So: **migration first, deploy second.** The old code on `main` ignores the column, so applying it early is safe.

## State found
- Production already has migrations up to **44** (applied 2026-12-20; 39-43 applied the same day). Only **45** is missing. Confirm before running (step A1).
- `scripts/apply-v2-migration.js` already lists 44 and 45 and skips anything already applied.
- The branch and `main` have diverged: 9 commits each way. `main` carries re-committed copies of some branch work (for example `a4c6283` is `33e062d`), which is why a plain merge conflicts.
- Dry-run merge of `origin/main` into the branch: **11 files, 19 conflict hunks**, none in the funnel files:

| File | Hunks |
|---|---|
| `prisma/schema.prisma` | 1 |
| `src/app/api/studio/campaigns/route.ts` | 3 |
| `src/app/client-acquisition/campaign-studio/page.tsx` | 4 |
| `src/components/SiteJsonLd.tsx` | 3 |
| `tests/integration/org-switch-isolation.test.ts` | 2 |
| `acq.css`, `campaign-studio/[id]/page.tsx`, `layout.tsx`, `forms/store.ts`, `studio/store.ts`, `docs/campaign-studio-forms-architecture.md` | 1 each |

## A. Migration (needs the owner's go-ahead; touches production)
1. **Check it is missing** (read-only): `SHOW COLUMNS FROM CampaignStudio LIKE 'funnel';` must return no row. Also confirm `CampaignForm` exists (migration 44).
2. **Back up**: `sh scripts/backup-db.sh` (the backup holds personal data; delete when no longer needed).
3. **Apply**: `node scripts/apply-v2-migration.js` and answer the prompt (or `--yes`). It uses `.env`, which is production. Do not run `prisma migrate`, `db push` or `next build` against it.
4. **Verify**: `SHOW COLUMNS FROM CampaignStudio LIKE 'funnel';` returns `json`, nullable. Open Campaign Studio on the live site: the list still loads.
5. **Roll back if needed**: run `prisma/migrations/45_campaign_funnel/down.sql` (single `DROP COLUMN`).

## B. Merge into `main`
Do the merge on the branch, not on `main`, so `main` only ever receives a tested result.
1. `git fetch origin` (another session also commits to `main`; re-check the divergence).
2. `git merge origin/main` on `feat/multitenant-phase-2a`. Resolve the 19 hunks. Rules: keep `main`'s behaviour where it already shipped (CRM and Campaign Studio on by default, workspace-scoped agents); keep the branch's funnel, form-embed and organisation-switch work; in `schema.prisma` keep **both** sides and make sure `CampaignStudio.funnel` and `destination` survive.
3. `npx prisma generate`, `npx tsc --noEmit -p .`, `npx vitest run` (or the project's test command). Fix anything the merge broke.
4. Run locally against the sample database (`sh scripts/local/dev.sh`, or the second-server recipe in the memory notes): open a campaign's results page, attach agents, check an article page for the tagged link.
5. Push the branch and open a PR to `main`. Do not merge from the command line without the owner's approval.
6. After approval, merge. The repository that deploys the live site builds `main`, so the merge **is** the deploy. Only do it after step A is finished.

## C. After deploy
- Live site: a campaign's results page loads and shows "Visitor to paying customer".
- A published visibility-agent article shows the closing link only when that agent is attached to a campaign with a published page.
- Watch the deploy logs for Prisma "column does not exist" errors; if seen, step A was missed.

## Known limits (unchanged)
Only clicks on the tagged article link are credited. A receptionist chat joins a campaign only through the same person's enquiry. Cost per customer uses the ad-spend currency; revenue uses each pipeline's own currency.
