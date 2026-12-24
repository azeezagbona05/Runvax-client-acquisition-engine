# Release: admin console and mobile experience

Branch `release/admin-and-mobile`: `feat/admin-upgrade` at `2a506d1`, which includes `main` at `6d9860e`.

## What ships

**Admin console (`/admin`)**
- Platform overview.
- Organizations: list, detail tabs, suspend and reactivate with a written reason.
- User details drawer with suspend and reactivate, and an Agent Registry.
- Agent Connect: Telegram, WhatsApp, API keys and webhooks, with revoke, switch-off and pause.
- Audit Logs across organizations, with filters and a logged CSV export. Staff actions are filed in the security stream.
- An email campaign template, "RUNVAX 3.0 launch countdown" (five daily emails). It is a template only.

**Mobile**
- CRM screens laid out for phones: lists, filters, conversations, contacts, calendar, appointments, pipeline, reports, automations.
- Fixes for over-wide Inbox, landing page and lead list screens, the assistant button position and logo size.

## Go-live

No database migrations, new dependencies, new environment variables or new cron jobs.

1. Merge the pull request into `main`. This deploys the live site.
2. Sign in at `/admin` and open Overview, Organizations, Agent Connect and Audit Logs.
3. On a test organization, suspend it, confirm its members lose access, then reactivate it.
4. On a phone, open the CRM and one conversation.

## Checks run

- Type check and `npm run build`: pass.
- Unit and UI tests: 2372 passed, 2 failed, both in `tests/ui/intro-video.test.tsx`. They also failed on the previous release branch.
- Integration tests against a local database: 980 passed.
- Browser check on a local production build with sample data:
  - Admin, desktop: Overview, All users, user drawer, Organizations and one organization, Agent registry, Agent Connect, Audit logs.
  - 390px wide: the CRM screens, Inbox, Saved lists and Campaign Studio. No page was wider than the screen.

## Not checked

- Suspend, reactivate, revoke, pause and CSV export were not clicked in the browser (they have unit tests).
- A real phone or Safari, and a conversation with messages in it.
- Admin screens with real volumes of data, and live Telegram or WhatsApp connections.

## Known issue

In the user details drawer, a strip about 30px high at the top of the screen is not covered. Cosmetic.

## Rollback

Revert the merge commit and redeploy. There are no schema changes to undo.
