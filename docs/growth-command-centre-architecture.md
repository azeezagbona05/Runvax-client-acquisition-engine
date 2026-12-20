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
