# Business Account billing — audit and implementation plan (2026-12-26)

## Audit

| Area | Today | Reuse |
|---|---|---|
| Identity and tenancy | `User`, `Organization` (personal + business), `Membership` with 5 roles, `Invitation` | All reused. No account layer existed. |
| Plans | `User.plan` = free/pro/agency, `PlanConfig` (per-user daily limits, USD display price) | Kept unchanged. A business plan grants one of these levels for daily limits and features. |
| Payments | `PaymentEvent` inbox, idempotent processing, retries, 7-day grace, refund review (`lib/billing`) | Reused. Business events are routed inside it. |
| Organisation creation | `POST /api/orgs`, up to 10 per user | Now limited by plan when the switch is on. |
| Super Admin | users, payments, plans, refunds, organisations | New "Billing" tab added. |
| Wallets and credits | `EmailWallet`, `OrgEmailWallet` | Not touched. |
| Audit | `OrgAuditLog`, `AdminAuditLog` | Reused, plus `BillingEvent` for account history. |

### Security findings
The five problems listed from earlier reviews (replay, expiry reset, lost webhooks, replay protection, ignored renewals) are handled by
the existing payment inbox. One gap remained: the amount check was skipped when the charge's currency differed from the plan's, was
missing, or no price was configured. Fixed to fail closed.

### Isolation risk (needs action before launch)
Prospecting data is scoped to the organisation only when `ORG_SCOPED_READS=1`. Without it, one person's organisations share leads and
campaigns. Set it (after the existing backfill) before selling multiple organisations.

## Design
- `BusinessAccount` (one per owner) + `BusinessAccountMember` (billing admins). `Organization.businessAccountId`.
- `BillingPlan` (NGN kobo, limits), `BusinessSubscription` (one per account, snapshots price and limits), `BillingInvoice`
  (server-side payment intent, invoice and receipt), `BillingEvent` (history, admin adjustments, notes).
- Status is derived from dates, so no scheduled job is needed to move an account between states.
- Restricted means read-only. Nothing is deleted.
- Migration `65_business_billing` is additive. **It must be applied before this code is deployed**, switch on or off, because
  `Organization` gains columns.

## Built (2026-12-26)
- Library: `src/lib/business/` (rules, accounts, entitlements, orgs, subscriptions, fx, admin).
- Customer: Settings → Billing & Plans (`/client-acquisition/settings/billing`), `/api/billing/business`, receipts.
- Admin: Billing & Subscriptions tab, `/api/admin/billing`.
- Enforcement: organisation creation (locked transaction), team invitations, AI employee creation, website connections,
  read-only organisations (`requireOrg`, `requireCrm`, campaign guards), feature level (`lib/usage.ts`).
- Tests: `tests/billing/business-rules.test.ts`, `tests/integration/business-billing.test.ts`.

## Rollout
1. Back up production, then apply migration 65 (before deploying this code).
2. Back up, apply migration `66_org_account_records` (before deploying the code that uses it), deploy, then set `ORG_SCOPED_READS=1` and redeploy.
   Unsetting the variable returns to account-wide reads. Plan usage, email credits, settings and MCP access stay per account.
3. In Paystack (test mode first) create NGN plans and paste their codes into Admin → Billing → Plans. Without codes there is no auto-renewal.
4. Confirm `/api/cron/expire-plans` is scheduled: it also retries failed payment events.
5. Set `BUSINESS_BILLING=1`, make one real test payment.

## Limits of this version
- Not exercised against the real Paystack API.
- Read-only restriction does not stop background jobs, public bots or forms, or routes outside the organisation guards.
- Team members get the paid feature level on interactive requests only; their header can still read "Free Plan".
- Enforced limits are organisations, team members, AI employees and websites. Prospecting, campaign, content, CRM and report access
  follows the plan's feature level (free/pro/agency).
- Legacy CRM team invitations do not count against seats until folded into memberships.
- Logos are https links; receipts are printable pages; refunds are started in Paystack.
- The old $6/$15 offer is removed: no new checkout, `/pricing` lists the new plans (needs the switch and "Pricing and checkout" on in
  Site controls). Existing subscriptions still renew. Marketing pages now quote the new naira prices, so deploy with the switch on.
- Annual billing is ten months' price (matches the home page).
- The FAQ and comparison pages say paid plans are not on sale; update that copy when the switch goes on.
