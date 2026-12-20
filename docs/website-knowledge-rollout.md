# Automatic website knowledge: rollout order

Status on 2026-12-19: built and tested locally. Not committed, not deployed. Nothing below has been run against production.

## The rule that matters

**Apply migration `36_knowledge_discovery` before deploying this code, even with the feature flag off.**

The flag (`KNOWLEDGE_DISCOVERY`) only controls the new website flow. The Prisma schema and the receptionist's retrieval use the new
columns and tables whatever the flag says. On a database without the migration, expect (from reading the code; not reproduced):

- the existing Knowledge Base list and adding sources fail;
- receptionists answer **without their knowledge**, silently, because retrieval errors are caught.

## Order

1. Back up the database.
2. Apply the earlier migrations this branch already depends on (org, CRM and others not yet on production). `CustomAgent.orgId`
   comes from `26_org_ownership_core`. See `database-migrations.md`.
3. Apply `36_knowledge_discovery`. It only adds columns and tables.
4. Deploy with `KNOWLEDGE_DISCOVERY` unset. Check that an existing receptionist still answers from its knowledge.
5. Set `KNOWLEDGE_DISCOVERY=1` for a preview or test environment first. Read one real website with the AI keys set.
6. Before turning it on in production, decide how rereads are scheduled (below).

Rollback: unset the flag to hide the new flow. The added columns and tables can stay.

## Settings

| Setting | Effect |
|---|---|
| `KNOWLEDGE_DISCOVERY=1` | Turns on the new website flow. |
| `CRON_SECRET` | Required by `/api/cron/knowledge-scan`. |
| `KNOWLEDGE_SCAN_BUDGET_MS` | Time budget for one cron run. |

The cron in `vercel.json` runs once a day and one run finishes only about one or two websites. A first read is driven by the owner's
open page; automatic rereads need the cron URL called about every 10 minutes by a scheduler.

## Not yet verified

- AI fact extraction and AI-written replies against a live model.
- A real business website (prices, hours and services have only been tested with fixtures).

## Migration numbering

`36_campaign_submissions` shares the number 36, and `37_campaign_tracking` also exists. The folders are independent. If this one is
renumbered, 38 is the next free number, and it must be done before it is applied anywhere.
