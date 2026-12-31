# RUNVAX MCP server

One remote MCP endpoint, `/api/mcp`, for ChatGPT, Claude and any other MCP client. It runs inside the Next.js app and calls the same service functions as the RUNVAX screens. User documentation is at `/developers/mcp`; its permission and tool lists are generated from the code.

Status: rollout Phase A (server, sign-in, settings, activity log, CRM tools). Not deployed. Off unless `MCP_CONNECTIONS=1`.

## Architecture

```
AI client -> /api/mcp (origin, token, size) -> server.ts (protocol) -> run.ts (limit, input, organization, role, timeout, output, log)
          -> tools/*.ts (thin) -> existing services (src/lib/crm/...) -> MySQL
```

| File in `src/lib/mcp` | Job |
|---|---|
| `server.ts` | Protocol only. Speaks 2026-07-28 (stateless) and the `initialize` versions 2025-11-25 to 2024-11-05 |
| `oauth/` | App registration, consent request checks, codes and tokens |
| `connections.ts`, `access.ts` | What was shared; which organization and role apply to this call |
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
| `crm:read` | `list_team_members`, `search_leads`, `search_customers`, `get_lead_details`, `get_pipeline`, `list_crm_tasks`, `get_crm_activities`, `get_customer_timeline` |
| `crm:create` | `create_lead`, `create_leads` (25 at most), `create_opportunity`, `create_crm_task` |
| `crm:update` | `update_lead`, `assign_lead`, `update_opportunity`, `update_crm_task` |

No tool deletes, sends, launches or publishes. Leads created here do not fire "new lead" automations. Changing a lead's status or an opportunity's stage can start an automation the team has switched on; the consent screen and the tool descriptions say so.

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
| Unit suite | 2,414 passed, 2 skipped |
| Integration suite, 3 parallel parts | 1,133 of 1,134 passed; the one failure was a test pattern matching a random id, fixed and re-run |
| MCP sign-in and protocol / tools and isolation | 19 / 12 passed (included above; re-run after the last change) |
| Migration 71 up, then down | Matches the new schema, then the old one, with no difference |
| Typecheck, production build | Clean |

## Client compatibility

| Client | Result |
|---|---|
| Official TypeScript SDK 1.32.3 with a real browser | 27 of 27 checks: discovery, registration, sign-in, consent, 9 tools with output validation, token renewal, disconnect |
| 2026-07-28 protocol | Request-level tests only; not tried with a released client |
| claude.ai, ChatGPT, Claude Code | Not tested. The web apps need a public https address |

## Deploying

1. Back up, then apply migration 71 (see `docs/release-runbook.md`).
2. Deploy with `MCP_CONNECTIONS` unset. Nothing changes for users.
3. Set `MCP_CONNECTIONS=1` and redeploy: the settings menu reads it at build time. `NEXTAUTH_URL` must be the public https address.
4. Check `/api/mcp/health`, then connect Claude and ChatGPT with a test organization before announcing it.

To switch off, unset the variable and redeploy. Connections stop working and are kept.

## Not built yet

Prospecting, Campaign Studio, AI Workforce, Visibility and SEO, Content Studio, conversations and appointments, Automation Builder. There is no approval queue for sends or publishing, because no tool here does either; those tools need one first.
