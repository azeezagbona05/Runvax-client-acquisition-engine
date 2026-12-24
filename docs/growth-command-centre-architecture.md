# Growth Command Centre: architecture assessment and Phase 1

Written 2026-12-12. The Command Centre is RUNVAX's own marketing department. It is admin-only and is not a customer feature.

## What RUNVAX is built on

Next.js 14 (App Router) on Vercel, Prisma with MySQL, NextAuth (password, Google, passkeys), a separate 12-hour admin session, Vercel Cron, Paystack, OpenAI, SMTP, Sentry, Vitest and Playwright.

## What to reuse

| Need | Existing piece | How it is used |
|---|---|---|
| Admin permissions | `requireAdmin()`, the `/growth` middleware rule | Every growth route and page (Phase 1) |
| Audit log | `AdminAuditLog` | Every admin action that changes something (Phase 3 onwards) |
| Scheduled jobs | `vercel.json` crons, `guardCron`, `AgentTask` queue | Automations (Phase 4) |
| Publishing with approval | Nova: MDX drafts, one GitHub pull request, merge publishes | Content workflow (Phase 3). No second publishing system |
| Blog | `content/blog`, `src/lib/blog.ts`, `sitemap.ts`, `llms.txt` | Content counts (Phase 1), crawl list (Phase 2) |
| Safe crawling | `safeFetch`, the acquisition crawler's address rules | Website audit and competitor monitoring (Phase 2) |
| Keyword plan | `content/blog/keyword-targets.md` | Starting keyword set (Phase 2) |
| Encrypted OAuth tokens | `IntegrationConnection`, `src/lib/integrations` | Social accounts (Phase 4) |
| Email sending | Platform campaigns, lifecycle emails | Growth campaigns (Phase 4) |
| Settings | `SiteSetting` | Agent switches, budgets, publishing limits (Phases 3 and 4) |

## What did not exist

- **No traffic data.** The GA4 component is in place, but `NEXT_PUBLIC_GA_MEASUREMENT_ID` is not set and runvax.com loads no Google tag.
- **No attribution.** Nothing recorded where a signup came from. This cannot be backfilled.
- **No Search Console connection.**
- **No currency on payments**, so money totals cannot be added up safely.
- **No demo request form.**

## Phase 1 (built)

- `/growth`: overview with 7, 28 and 90 day views. `/growth/settings`: connection status and tests.
- The earlier agent page moved from `/growth` to `/growth/studio`. `/growth/seo` is unchanged.
- First-party visit counting and first/last-touch signup attribution (`src/lib/growth`, `/api/growth/collect`).
- Search Console and GA4 readers using a Google service account, read-only.
- Two new tables, `GrowthVisit` and `GrowthAttribution` (migration `23_growth_foundation`).

Tables for keywords, competitors, content, issues and recommendations are added with the phase that first uses them.

### Privacy

No IP address or user agent is stored. The visitor hash changes daily. A 90-day first-party cookie holds only the source and landing page. Do Not Track and Global Privacy Control are honoured. `GROWTH_TRACKING=off` stops recording. The privacy page now describes this. Whether EU or UK visitors need a consent prompt for the attribution cookie is a legal question that has not been answered.

### To put it live

1. Apply migration 23 to production: `./scripts/apply-v2-migration.sh` (asks before applying). Back up first. Until it is applied, the site works and nothing is recorded.
2. Deploy.
3. Connect Search Console (steps on `/growth/settings`).

### Tested

Unit tests, plus on a disposable local MySQL: apply, rollback, re-apply, and the overview queries. In a local browser: visit from Google, signup, attribution, admin screens. **Not tested: the Google APIs against a real account.**

## Phases still to build

| Phase | Contents | Needs from you |
|---|---|---|
| 2 | Site crawler and issue list, indexing checks (URL Inspection), PageSpeed, keyword and query tracking, competitors | Search Console connected. A keyword-volume and backlink provider if you want volume, difficulty and links (paid) |
| 3 | Topic clusters, briefs, drafts, quality and fact checks, approval, internal links, content performance | Decision on daily publishing volume (below) |
| 4 | Orchestrator and agents, budgets, execution log, social publishing | Social platform app approvals, which can take weeks |
| 5 | Payment currency, revenue by channel and keyword, recommendations measured against outcomes, reports | |

Search Console reports queries by page, not by signup. "Which keywords attract registrations" can only be estimated through landing pages, and will be labelled that way.

## Found during the inspection

1. **The live home page advertises prices that are hidden.** Its structured data (on every page, from `src/app/layout.tsx`) lists ₦9,999 and ₦24,999, and its FAQ says $6 and $15, while `/pricing` redirects away. Search engines and AI assistants read this.
2. **The uncommitted Nova change drafts six posts a day.** That is about 180 a month on top of 187 live posts, from rotating reader, subject and angle lists. It conflicts with the rule against mass-produced content, and search engines penalise that pattern. Recommended: two or three a week, chosen from search data.
3. **The older agent prompts are out of date.** They describe "ProspecTool", a tool for Nigerian web designers, at `prospecttool.com`. Their output should not be used until Phase 3 replaces the prompt.

## Phase 2 (built 2026-12-23, local, uncommitted, no migration)

- `/growth/keywords`: closest-to-page-one queries, page-one queries with weak click-through, searches no post targets, and each live post's first tag tracked against real searches. No volume or difficulty: no keyword provider is connected.
- `/growth/search`: clicks, impressions, CTR and position against the previous period; query and page movers; devices; countries.
- `/growth/health`: audits every sitemap page from the browser in batches of 10 (title, description, H1, canonical, noindex, alt text, structured data, duplicates, thin pages), robots.txt and sitemap check, and per-page PageSpeed and Search Console URL Inspection.
- `/growth/competitors`: up to 10 competitors (default apollo.io, clay.com, hunter.io). Manual "Check now" reads the home page and sitemap, and reports changes since the previous check. Stored in `SiteSetting`, so no new table.
- Keyword, search and indexing data need Search Console connected. Website Health and Competitors work without it.
- Tested: unit tests (`tests/growth/phase2.test.ts`) and the page audit against real rendered pages. **Not tested: the Google APIs against a real account, PageSpeed, the competitor fetch against live sites, or the pages in a signed-in browser** (admin sign-in needs an emailed code).
- Optional env var: `PAGESPEED_API_KEY` raises the free PageSpeed quota.

## Phase 3: Content Command Centre (built 2026-12-24, local, uncommitted)

- `/growth/content`. **Pipeline**: idea → brief → draft → checks → approval → pull request. Merging the pull request publishes (same rule as Nova); closing it discards. **Library**: every live post with words, links in/out, age, Search Console clicks and a "what to do" (unlinked, near page one, low click-through, stale). **Topic clusters**: by category.
- Table `GrowthContent`, migration `61_growth_content` (one new table, additive). **Not applied anywhere except a disposable local database.** Until applied on prod the pipeline tab says so; Library and Clusters work without it.
- Checks that block approval: bad or taken slug, missing or over-long description, under 600 words, H1 or frontmatter in the body, broken blog links, script/iframe HTML. Warnings: keyword not in the first 150 words, fewer than 3 internal links, near-duplicate title, stock phrases, sentences with numbers or strong claims.
- Approval requires: no blocking checks, an AI fact check run on the exact current text (against RUNVAX's own help docs), and, when claims or unsupported statements exist, an explicit confirmation. Editing withdraws approval and the fact check. Approval and pull requests are written to the admin audit log.
- **Publishing cap**: 3 posts per rolling 7 days sent for review (`GROWTH_MAX_POSTS_PER_WEEK`, max 14). This answers the open volume question conservatively; Nova's daily cron is separate and unchanged.
- Needs `OPENAI_API_KEY` (brief, draft, fact check) and `GITHUB_TOKEN`/`GITHUB_REPO` (pull request). Without them the page says what is missing.
- Not built (still Phase 3 in the menu): **Organic Traffic**. Not tested: real OpenAI output quality, a real GitHub pull request, the page in a signed-in browser.

## Organic Traffic (built 2026-12-24, local, uncommitted, no migration)

- `/growth/traffic`: organic and AI-assistant visitors against the previous period (only when tracking covered it), share of all visitors, daily trend, search engines, assistants, landing pages by kind and by page, and a visit-to-account-to-verified-to-paid funnel for accounts whose first visit was organic.
- Cross-checks: Search Console clicks beside our own count for the same dates, and GA4 organic sessions. A low ratio of ours to Google's means tracking is being blocked or missing on some pages.
- Own first-party counts only (no new table; reads `GrowthVisit`, `GrowthAttribution`, `Payment`). Limits: AI assistants are counted only when they identify themselves; "paid" means any successful payment to date; money is not shown (payments still have no currency, Phase 5).
- Tested: unit tests and the SQL against a disposable local MySQL (`tests/integration/growthTraffic.test.ts`). Not tested in a signed-in browser or with real traffic.

## Phase 4 (built 2026-12-24, local, uncommitted)

Migration `62_growth_phase4` adds six tables (`GrowthPrompt`, `GrowthAiCheck`, `GrowthLink`, `GrowthSocialPost`, `GrowthCampaign`, `GrowthRun`), additive only. Apply 61 then 62. **Neither is on production.**

| Page | What it does | What it does not do |
|---|---|---|
| `/growth/visibility` | Asks a list of customer questions to `gpt-4o-mini` and records whether RUNVAX and other brands are named; checks robots.txt for AI crawlers and llms.txt | No web search, so it is not what ChatGPT or Perplexity show with browsing |
| `/growth/authority` | Referring sites from our own visits; a link register; checks a page for a link to RUNVAX (and nofollow) | No backlink index or authority score (needs a paid provider) |
| `/growth/social` | AI drafts from articles with tagged links, ready/posted tracking, visitors by network | No publishing or engagement numbers (needs approved platform apps) |
| `/growth/conversion` | Visit → sign-up page → account → verified → used → paid, by landing page, with rules that state their numbers | No A/B testing or session recording |
| `/growth/campaigns` | Tagged links; visitors, accounts, paid and cost per account/customer from hand-entered USD spend | No ad platform connection |
| `/growth/automations` | Weekly AI check, site health check, competitor watch; off by default; logged; monthly AI-call budget | No publishing, posting or email |

- Cron: `/api/cron/growth-automations`, daily on cron-job.org with the `CRON_SECRET` bearer header. Runs at most one due automation per call.
- Tested: unit and MySQL integration tests; all Growth pages loaded signed in (local database, no external keys) with no browser errors; the health check ran over all 213 sitemap pages. **Not tested:** OpenAI, GitHub, Google and PageSpeed calls, and competitor or link fetches against live sites.
- Found by the health check: `/market-brief` is in the sitemap but redirects to a `noindex` page; 98 pages have titles over 65 characters; 16 have no social image.

## Phase 5 (built 2026-12-24, local, uncommitted)

- `/growth/leads`: every new account with first and last source, landing page, campaign, stage and money to date; money received per period by channel, landing page and campaign (first or last visit credit); CSV export (audit-logged, formula-safe). Searches behind sign-ups are an estimate from the landing page's Search Console queries.
- `/growth/reports`: period against the previous one; channels, landing pages, what to fix, published articles, automation results; Markdown download and print. Recommendations can be taken on or dismissed, and are judged 28 days after "done" against the metric they named.
- Money: per currency, never converted or added together, net of processed refunds. Uses `Payment.currency` (migration 24); older payments without it show as "currency not recorded". The `Payment` table is unchanged.
- Migration `63_growth_actions`: one new table. **Not on production.** Apply 61, 62, 63 in order.
- Tested: unit, MySQL integration, and both pages signed in on a local database. Not tested: Search Console estimates against real data.
