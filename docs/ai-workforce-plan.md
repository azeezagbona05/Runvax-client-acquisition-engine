# AI Agents → AI Workforce: migration plan

One module, renamed. No database migration, no new agent engine, no changes to how any agent runs.

## Renamed

| Before | After |
|---|---|
| Sidebar group "AI Agents" | "AI Workforce" |
| Home quick action "Build an AI Agent" | "Create AI Employee" |
| Home card "Visibility Agent" | "AI Workforce", opens the overview |
| Help, support and audit-log labels "AI agents" | "AI Workforce" / "AI employees" |

Public marketing pages and the admin panel keep "AI Agents".

## Reused without change

- Visibility Agent and AI Receptionist workspaces, menus and URLs (`/visibility/...`, `/receptionist/...`).
- `CustomAgent` records, their settings, deployments, knowledge, Telegram and website connections.
- The agent page `/agents/[id]`.
- The agent builder (describe the job → proposed setup → review → saved switched off → switch on). This is "Create AI Employee".
- The six built-in campaign specialists and their log (`/campaign-agents`).

## Pages

| Menu entry | URL | Before |
|---|---|---|
| Workforce Overview | `/agents/overview` | new |
| My AI Employees | `/agents` | redirected to the receptionist list |
| Create AI Employee | `/agents/new` | redirected to the receptionist builder |
| Work Schedule | `/agents/schedule` | new |
| Activity & Reports | `/agents/activity` | new |

`/agents/new?template=...` still redirects to the matching builder. All four new pages read one endpoint,
`GET /api/client-acquisition/agents/workforce`, limited to the selected workspace.

## How background work is assigned to employees

| Background job | Employee | Shown to the customer as |
|---|---|---|
| `run-agents` | each Visibility Agent | website review, article ideas and drafts, scheduled publishing |
| `run-outreach-campaigns` | Outreach and Follow-up specialists | daily sending and follow-ups, only for campaigns you started |
| `check-replies` | Reply Intelligence specialist | daily mailbox check |
| `knowledge-scan` | the Receptionist that uses the source | re-reading your website |
| (answers on demand) | each Receptionist | answers visitors at any time |

Not shown, because they are platform upkeep or not an employee's work: plan expiry, lifecycle and onboarding
emails, admin brief, blog post generation, sweeps, CRM reminders, lead enrichment. The classic (V1) jobs
(`auto-prospect`, `prepare-drafts`, `run-tasks`, `run-campaigns`) are also left out because V1 is frozen.

The page has no switches: customers change work only through an employee's or campaign's own settings.

## What is counted

- **Tasks completed:** website reviews, website audits, articles written, visitor conversations handled, campaign actions logged.
- **Running:** articles being written, audits and topic searches in progress.
- **Needs attention:** failed runs, failed articles, failed deliveries to a website, unreadable knowledge sources.
- **Waiting for you:** article drafts, visitors asking for a person, suggested replies not yet answered.

## Not included yet

- Conversion Agent: does not exist.
- Prospecting Agent as an employee: today it is a search planner inside Find Prospects and keeps no record of its runs.
- Career Agent: parked. Telegram and WhatsApp are channels, not employees.
- Custom employee execution (a later stage, after this view is stable).
