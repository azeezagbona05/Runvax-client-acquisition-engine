# RUNVAX MCP server

One remote MCP endpoint, `/api/mcp`, for ChatGPT, Claude and any other MCP client. It runs inside the Next.js app and calls the same service functions as the RUNVAX screens. User documentation is at `/developers/mcp`; its permission and tool lists are generated from the code.

Status: rollout Phases A (server, sign-in, settings, activity log, CRM tools), B (prospecting), C (campaigns and AI Workforce), D (visibility, Content Studio, conversations and appointments) and E (CRM automations). Not deployed. Off unless `MCP_CONNECTIONS=1`.

## Architecture

```
AI client -> /api/mcp (origin, token, size) -> server.ts (protocol) -> run.ts (limit, input, organization, role, timeout, output, log)
          -> tools/*.ts (thin) -> existing services (src/lib/crm, prospecting, campaigns, studio, agents) -> MySQL
```

| File in `src/lib/mcp` | Job |
|---|---|
| `server.ts` | Protocol only. Speaks 2026-07-28 (stateless) and the `initialize` versions 2025-11-25 to 2024-11-05 |
| `oauth/` | App registration, consent request checks, codes and tokens |
| `connections.ts`, `access.ts` | What was shared; which organization and role apply to this call |
| `workspace.ts` | Limits campaign and AI Workforce reads to the checked organization |
| `registry.ts`, `tools/` | Tool definitions (zod in, zod out, permission, minimum role, version) |
| `run.ts` | The one path every tool call takes |
| `idempotency.ts` | A repeated create returns the first answer |
| `personalTools.ts`, `token.ts` | The older read-only personal token. Unchanged |

## Database: migration `71_mcp_connections`

Six new tables, no change to an existing one: `McpClient`, `McpConnection`, `McpConnectionOrg`, `McpToken` (SHA-256 only), `McpCallLog`, `McpIdempotency`. `down.sql` drops them.

## Routes

| Route | Purpose |
|---|---|
| `POST /api/mcp` | The endpoint |
| `GET /api/mcp/health` | Readiness |
| `GET /.well-known/oauth-protected-resource/api/mcp` | RFC 9728 metadata |
| `GET /.well-known/oauth-authorization-server` | RFC 8414 metadata |
| `POST /api/oauth/register`, `token`, `revoke` | RFC 7591, token endpoint, RFC 7009 |
| `/oauth/authorize`, `POST /api/oauth/authorize` | Consent screen and its answer |
| `GET /api/client-acquisition/mcp-connections`, `DELETE .../[id]` | Settings page |

## Tools

| Permission | Tools |
|---|---|
| none | `list_organizations` |
| `prospecting:read` | `search_businesses`, `discover_prospects`, `get_prospect_details`, `enrich_prospect`, `verify_contact_email`, `get_lead_lists` |
| `prospecting:create` | `create_lead_list`, `add_to_lead_list` |
| `crm:read` | `list_team_members`, `search_leads`, `search_customers`, `get_lead_details`, `get_pipeline`, `list_crm_tasks`, `get_crm_activities`, `get_customer_timeline` |
| `crm:create` | `create_lead`, `create_leads` (25 at most), `create_opportunity`, `create_crm_task`, `save_businesses_to_crm` (40 at most) |
| `crm:update` | `update_lead`, `assign_lead`, `update_opportunity`, `update_crm_task` |
| `campaigns:read` | `list_campaigns`, `get_campaign_details`, `get_campaign_performance`, `get_campaign_replies` |
| `campaigns:create` | `generate_campaign_draft` |
| `campaigns:update` | `update_campaign_draft`, `pause_campaign` |
| `campaigns:execute` | `resume_campaign` |
| `workforce:read` | `list_ai_employees`, `get_ai_employee_details`, `get_ai_employee_status`, `get_ai_employee_activity`, `get_ai_employee_performance`, `get_work_schedule`, `get_agent_execution_history` (manager and above) |
| `workforce:update` | `pause_ai_employee` |
| `visibility:read` | `get_website_visibility`, `get_seo_performance`, `get_tracked_keywords` |
| `content:read` | `list_content`, `get_content_details`, `get_content_publishing_status`, `get_publishing_history` (manager and above) |
| `content:create` | `generate_content_brief`, `generate_article_draft`, `create_content_draft` |
| `content:update` | `update_content_draft`, `submit_content_for_approval` |
| `content:execute` | `schedule_approved_content`, `publish_approved_content` |
| `conversations:read` | `search_conversations`, `get_conversation_details` |
| `conversations:update` | `summarise_conversation` |
| `appointments:read` | `list_appointments`, `find_appointment_times` |
| `appointments:create` | `create_appointment` |
| `appointments:update` | `update_appointment`, `cancel_appointment` |
| `automations:read` | `list_automations`, `get_automation_details`, `get_automation_execution_history` |
| `automations:create` | `create_automation_draft` (manager and above) |
| `automations:update` | `update_automation_draft`, `pause_automation` (manager and above) |
| `automations:execute` | `activate_automation` (manager and above) |

No tool deletes, starts a campaign for the first time, replies to a customer or approves an article. `resume_campaign` makes RUNVAX send campaign email; the appointment tools make it email the customer about their booking. Leads created here do not fire "new lead" automations. Changing a lead's status or an opportunity's stage can start an automation the team has switched on; the consent screen and the tool descriptions say so.

## Prospecting rules

- Find Prospects and the tools share one implementation: `businessSearch.ts`, `businessDetails.ts`, `businessPeople.ts` and `leadListStore.ts` in `src/lib/prospecting`.
- A new search uses the person's daily limit. A repeat within 7 days is free. Blocked places are refused before anything is counted.
- Saves name a stored search and its business ids, and the server copies the details, so an assistant cannot alter or invent a phone number.
- A found business becomes a CRM company. It becomes a lead only when it has a phone number, the same rule the CRM screens use. A company the team removed is not brought back.
- `discover_prospects` uses the person's own Apollo key and returns no contact details. Paid email reveals are not available as a tool.
- `verify_contact_email` checks the domain only and says so. Emails an assistant adds to a list are saved as unverified.
- `enrich_prospect` may take 50 seconds, so the route allows 60.
- Connections made before a permission existed must reconnect to get it.

## Campaign and AI Workforce rules

- Campaign tools cover both kinds: email campaigns (`OutreachCampaign`) and Campaign Studio (`CampaignStudio`, called marketing). Pause, resume and replies apply to email only.
- Creating and starting rules live in `src/lib/campaigns/email.ts`, shared with the campaign pages.
- `generate_campaign_draft` uses the app's own planners and the person's daily AI allowance. It adds no contacts and no landing page.
- `update_campaign_draft` works only on a campaign that has never been started, checked again in the write itself. So an assistant's words are never sent before a person has pressed Run.
- In marketing drafts, ad lines claiming a price, number, award or guarantee that is not in the brief are dropped and reported.
- `resume_campaign` needs its own permission, a campaign a person already started, a plan with sending, the right role or ownership, a connected mailbox and someone left to send to. The scheduled run then applies the daily limit, sending hours and opt-outs.
- While `ORG_SCOPED_READS` is off, people see only their own campaigns here, as on the screens.
- AI Workforce tools read `loadTeam`, the same function as the screen. Instructions, knowledge and secrets are never returned.
- An AI employee can be paused but not switched on: RUNVAX has a person confirm its setup and knowledge first.

## Visibility and content rules

- Content changes need the manager role, as in Content Studio. The lifecycle in `src/lib/content/lifecycle.ts` decides every step.
- There is no approve tool. Scheduling and publishing accept only an article a person approved, and scheduling only when the publishing mode allows it.
- `update_content_draft` works on draft, waiting and failed articles. The save repeats the state check, so an approval given meanwhile is never applied to other words. The Approve button sends the version on the screen and is refused if the article changed since.
- Articles an assistant writes have source `ai`, no `agentId` and no stored quality verdict, so autopilot never publishes them. The quality check is run and returned, not saved.
- `generate_article_draft` uses the Visibility Agent's own queue. On autopilot such an article can go live after passing the check, so there it also needs `content:execute`. A call waits up to 42 seconds; after that the queue finishes the job.
- Briefs and written articles need the Pro or Agency plan and a Visibility Agent, and count against its owner's AI allowance, the same as in the app.
- `get_search_console_metrics` is not offered. Customers cannot connect Search Console to RUNVAX, and the Search Console data in this system is RUNVAX's own.

## Conversation and appointment rules

- Conversations follow the CRM's visibility: agents see their own and unassigned ones. Replying is not offered, because it reaches a real customer.
- Appointments use the diary's booking service, so free times, clashes and time off hold. Agents cannot change a colleague's appointment.
- Booking, confirming, moving and cancelling email the customer through the usual recipient checks, and can start an automation. Each answer has `customer_told`, which says when the customer was not told, for example because no email address is on file.
- `find_appointment_times` is an addition to the original tool list: booking needs service, staff and free-time ids.

## Automation rules

- These are the CRM's own automations and follow-ups (`src/lib/crm/automation`), the same rows and engine as the screens. The Automation Builder page plans campaign email sequences, which the campaign tools cover.
- Drafts made here always ask a person before each message to a customer. The tools cannot turn that off, approve a message, archive or delete.
- An automation that sends without approval can be neither edited nor switched on here, even if it was on before.
- `update_automation_draft` and `activate_automation` need the `version` last read. The check is part of the write, so nobody switches on words they have not seen.
- Only a draft that has never been on can be edited.
- `get_automation_details` says what switching on would start: leads already quiet, customers part way through, and messages already approved. The lead count uses the engine's own query, `quietLeads`.
- A condition the trigger cannot check, or a step field that would do nothing, is refused rather than dropped.
- History follows the CRM's visibility and leaves out message text.
- `pause_automation` is an addition to the original tool list, so whatever can be switched on here can be stopped here.

## Security rules

- Sign-in: authorization code with PKCE S256, public clients only, exact return addresses (any port on localhost), `resource` and `iss` checked or sent.
- Access tokens last 1 hour, refresh tokens 60 days and one use. Reusing a code, or a refresh token after 60 seconds, ends the connection.
- Every call re-reads the token, connection, account status, membership, role, Business Account and billing restriction. An `organization_id` from the client only selects from that checked list.
- One connection covers organizations of one Business Account.
- Output passes through the tool's output schema, so a field that is not declared is never returned.
- `McpCallLog` keeps who, which app, organization, tool, result, duration and record ids for 180 days. It never keeps request or answer content. Changes are also written to the organization's audit log.
- Answers to create requests are kept for up to 24 hours, so a repeated request is not carried out twice. The 15-minute CRM job removes expired ones. Erasing a customer for good blanks the stored answers of every connection to that organization.
- An app RUNVAX does not recognise is labelled as unchecked, with the address it returns to, and is never redirected to without a click.

## Adding a tool

1. Call an existing service with `ctx.actor`; do not query another way or write new business rules.
2. Define it with `defineTool` in `tools/<area>.ts` and add it to `tools/index.ts`. A new area needs scopes in `scopes.ts`.
3. Use `ctx.ref` for touched records and `ctx.audit` for changes. Set `creates` when a repeat would make a duplicate.
4. Never change an existing tool's meaning. Add optional fields, or a new name.
5. Extend `tests/integration/mcp-tools.test.ts`. Its cross-organization test picks up any tool that takes a known id.

## Test results (2026-12-31, local, disposable MySQL)

| Check | Result |
|---|---|
| Unit suite | 2,416 passed, 2 skipped |
| Integration suite, 3 parallel parts | 1,228 tests. All pass except one import-speed test, which can only be timed on a computer that stays awake; it failed the same way without the automation tools |
| The autopilot rule, and three automation rules (approval, version when switching on, version when editing), each broken on purpose | A test fails each time, as it should |
| Creating and starting a campaign, before and after the rules moved into a shared service | The same 4 tests pass on both |
| Find Prospects routes, before and after their logic moved into shared services | The same 7 tests pass on both |
| Migration 71 up, then down | Matches the new schema, then the old one, with no difference |
| Typecheck, production build | Clean |

Google Places and Apollo were answered locally, and campaign drafts were written by the built-in planner, and article writing used a stand-in model. No test contacted Google, Apollo, an AI provider or a mail server.

## Client compatibility

| Client | Result |
|---|---|
| Official TypeScript SDK 1.32.3 with a real browser | 78 of 78 checks: discovery, registration, sign-in, consent, tools with output validation, finding and saving businesses, campaign drafts, AI Workforce, booking and cancelling, an automation from draft to on to paused, an article from draft through a person's approval to published, token renewal, disconnect |
| 2026-07-28 protocol | Request-level tests only; not tried with a released client |
| claude.ai, ChatGPT, Claude Code | Not tested. The web apps need a public https address |

## Deploying

1. Back up, then apply migration 71 (see `docs/release-runbook.md`).
2. Deploy with `MCP_CONNECTIONS` unset. Nothing changes for users.
3. Set `MCP_CONNECTIONS=1` and redeploy: the settings menu reads it at build time. `NEXTAUTH_URL` must be the public https address.
4. Check `/api/mcp/health`, then connect Claude and ChatGPT with a test organization before announcing it.

To switch off, unset the variable and redeploy. Connections stop working and are kept.

## Not built yet

Search Console figures, until customers can connect their own. Adding contacts to a campaign, starting one, answering a reply and publishing a page are done in RUNVAX; there is no approval queue for them here, and tools for them would need one first.
