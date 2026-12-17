# Multi-tenant Phase 0 + 0b report (2026-12-17)

Scope: safety foundation and payment fixes only. No org models, no production data touched, no production migration run.

## Verified vulnerabilities (against real code and a real MySQL)
1. **Webhook idempotency never worked.** It wrote a marker `Payment(userId:'system')`, but `Payment.userId` has a foreign key to `User`; the insert fails (ERROR 1452, reproduced locally) and the code swallowed it. Replays were never skipped.
2. **`/api/payments/verify` is a public, replayable GET** that set `plan = metadata.plan ?? 'pro'` and `planExpiresAt = now + 35d` on every call, with no amount check. Replaying the redirect URL extended a plan indefinitely.
3. The webhook swallowed all errors and returned 200, so a failed event was never retried.
4. `charge.success` renewals without `metadata.userId` were silently dropped (needs checking against real Paystack payloads).
5. `invoice.payment_failed` and `subscription.disable` downgraded immediately (no grace).

## What changed
- **Event inbox** (`PaymentEvent`, unique `(provider, eventKey)`): webhook and checkout redirect record the event first, then apply it once inside one DB transaction. Failures return 500 (Paystack retries), the cron retries stuck events, and events go `dead` after 5 attempts for admin replay.
- **verify** no longer writes a plan: it asks Paystack, then feeds the same event key as the webhook (`charge.success::<ref>`).
- **Amount check**: a charge below the plan price is held (`ignored: amount_mismatch`, audited); an admin can replay with `override`.
- **No default plan**: unknown plan => ignored.
- **Grace period (7 days)**: a failed renewal or cancelled subscription sets `User.graceEndsAt`; the cron downgrades only when both `planExpiresAt` and `graceEndsAt` have passed, and re-checks that inside the write so a late payment wins.
- **Refunds (review policy)**: refund events open a `PaymentRefund` review and never change access. Only an admin decision (`keep_access` / `revoke_access`, idempotent, conflicting decision => 409) can.
- **History**: `SubscriptionHistory` (append-only, deduped, survives account deletion) records activation, renewal, failure, grace, expiry, refund review/decision, trial, manual admin change.
- **Phase 0 tooling**: `scripts/tenant/route-inventory.mjs` -> `docs/multitenant/route-inventory.md` (239 routes, 0 violations) and tripwire `tests/security/route-guards.test.ts`. Existing sender tripwire updated for `src/lib/billing/mail.ts` (mails only the paying account).
- `scripts/tenant/dev-db.sh`: disposable local MySQL helper (reset / apply N / down N / drift), bound to 127.0.0.1:3399.

## Migration
`prisma/migrations/24_payment_safety` (additive; `down.sql` is a manual rollback). Adds `User.graceEndsAt`, `Payment.currency/provider`, tables `PaymentEvent`, `SubscriptionHistory`, `PaymentRefund`. Registered in `scripts/apply-v2-migration.js` (tested: apply, re-apply = "Nothing to do", up/down/up, no schema drift).

**Migration ordering hazard:** migration folders are not zero-padded, so Prisma sorts `10_` before `5_`; `prisma migrate deploy` cannot build the schema from scratch. Production was built with `db push` + `apply-v2-migration.js`. Always use the apply script (or `dev-db.sh`).

## Tests
- `npx tsc --noEmit`: clean.
- Unit: 136 files, 1815 tests pass (baseline was 1805; +10 billing, +2 route guards).
- Integration (real MySQL 9.4 on :3399): 14 files, 88 tests pass, including `billing.test.ts` (22): bad signature, 10x replay, 6 concurrent deliveries, redirect replay does not extend, webhook+redirect race, retry after failure, grace and cron, amount mismatch + override, refund review/decision incl. concurrent opposing decisions.
- Not tested: real Paystack payloads, real email delivery, a real production database.

## Local DB recipe
Throwaway server: `mysqld --no-defaults --port=3399 --bind-address=127.0.0.1 --datadir=<scratch>/mysql3399/data --skip-log-bin --mysqlx=OFF`. Then `scripts/tenant/dev-db.sh reset`, and `TEST_DATABASE_URL=mysql://root@127.0.0.1:3399/runvax_mt npm run test:integration`. Stop with `mysqladmin -h127.0.0.1 -P3399 -uroot shutdown`, confirm it exited, then delete the datadir.

## Rollback / restore
- Code: revert the commit; the old routes are in git history. New tables are unused by old code.
- Schema: `prisma/migrations/24_payment_safety/down.sql` (drops the three tables and the new columns; `SubscriptionHistory` data would be lost).
- **No production backup was taken** (`scripts/backup-db.sh` reads the production `.env.local`; running it needs your go-ahead).

## Risks and open items
- `subscription.disable` now starts a 7-day grace window instead of downgrading at once (behaviour change, per the grace decision).
- Refund payload field names are parsed defensively but unverified against real Paystack refund events.
- Renewals without our metadata are matched by subscription code, then customer code, and keep the user's current plan; unmatched renewals are ignored and audited (`payment_unresolved_user`). Check the admin audit log after the first real renewals.
- Legacy `Payment` rows with `userId='system'` cannot exist (FK), so no cleanup is needed; a read-only production check is still advisable.
- The route inventory is static (it detects a guard being used, not that it is correct).
- No admin UI yet for events/refunds (API only): `GET /api/admin/payments/events`, `POST /api/admin/payments/events/[id]`, `GET /api/admin/refunds`, `POST /api/admin/refunds/[id]`.
- Inngest/Upstash not adopted; needs your vendor approval before Phase 3.
