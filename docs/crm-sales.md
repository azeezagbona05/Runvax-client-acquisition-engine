# CRM sales: products, sales, payments, invoices, receipts, team, commission and customer portal

This extends the CRM in `docs/crm-architecture.md`. It adds to the same customers, people, organizations, notifications, email and audit log. It is not a second CRM.

## Where things are

| Area | Screens | Service code | API |
|---|---|---|---|
| Products, services, units, categories | `/crm/products` | `src/lib/crm/sales/catalogue.ts` | `/api/crm-core/products`, `/catalogue` |
| Sales | `/crm/sales`, `/crm/sales/new`, `/crm/sales/[id]` | `sales.ts`, `money.ts` | `/api/crm-core/sales` |
| Payments, refunds | on the sale; `/crm/payments` | `payments.ts` | `/api/crm-core/sales/[id]/payments`, `/payments` |
| Invoices, receipts, PDF, sending | `/crm/invoices`, `/crm/receipts` | `invoices.ts`, `receipts.ts`, `documents.ts`, `pdf.ts` | `/api/crm-core/invoices`, `/receipts` |
| Team, roles | `/crm/team`, `/join` | `team.ts`, `permissions.ts`, `access.ts` | `/api/crm-core/sales-team` |
| Commission | `/crm/commission` | `commission.ts` | `/api/crm-core/commissions`, `/commission-rules` |
| Document settings | `/crm/config/documents` | `settings.ts` | `/api/crm-core/sales-settings` |
| Reports | `/crm/reports/sales` | `reports.ts` | `/api/crm-core/sales-reports` |
| Files | on the customer, sale and payment | `files.ts` | `/api/crm-core/files` |
| Customer portal | `/portal`, `/portal/join` | `src/lib/crm/portal/` | `/api/portal/*` |
| AI agents and connected apps | chat agents; MCP tools | `agentCatalogue.ts`, `src/lib/mcp/tools/sales.ts` | MCP |

Turn everything off with `CRM_SALES=0`. The rest of the CRM then works as before.

## Rules worth knowing

**Money**
- Amounts are decimals in the database and whole minor units in code. Floating point is never used.
- A sale line keeps its own name, unit, price, cost and tax. Changing a product never changes a past sale.
- A sale is a draft, pending, confirmed or cancelled. "Partially paid", "paid" and "refunded" are worked out from confirmed payments.
- A payment that is only recorded counts for nothing until somebody allowed to confirms it.
- The same request sent twice records one payment. A payment that looks the same as an earlier one is refused until the person confirms it is a second one.
- Once money is recorded or an invoice is issued, what was sold is fixed.
- Nothing financial is deleted. A refund or a reversal is a new record next to the original, with its own receipt.
- A refund does not make the customer owe the money again.
- Numbers come from a locked counter per organization. They can move forward, never back.
- An issued invoice or receipt keeps the business details it was issued with, including the logo.

**People**
- The organization roles stay: owner, admin, manager, agent (shown as sales representative), viewer. Finance, Team lead and the organization's own roles sit on top.
- Permissions are resolved on the server for every request. Nobody can give a permission they do not hold.
- Who sees which records is one of: their own, their team's, everybody's. An admin decides whether salespeople also see unassigned records.
- Only an owner or admin can approve or pay out their own commission.

**Commission**
- The rules are copied onto the sale when it is confirmed. Later changes to a rule do not touch it.
- A change (a payment, a refund, a reversal) adds a line for the difference. Approved and paid lines are never rewritten.
- "Percentage of the money received" gives commission in proportion to what was paid, so a deposit earns only its share. Tax is left out.

**Customer portal**
- A portal customer is a RUNVAX sign-in with a portal access record. They are not a member of the organization, and no staff route accepts them.
- The invitation link goes only to the customer's own mailbox, works once and lasts 7 days. Only its hash is stored.
- One sign-in can belong to several businesses. Each opens on its own, and nothing is added up across them.
- Customers see agreed sales, issued invoices, receipts, payments, shared files, their appointments and messages. Notes for the team, costs, commission and salespeople are never selected.
- Access is checked on every request, so removing it works at once. Opening a document is written to the audit log.

## Database

Four migrations, all new tables only: `73_crm_catalogue`, `74_crm_sales`, `75_crm_commissions`, `76_crm_portal`. Each has a `down.sql`. No existing table or row is changed.

Apply them before the code is deployed:

```
DATABASE_URL=… node scripts/apply-v2-migration.js --only=73,74,75,76
```

Take a backup first. Until the tables exist the CRM falls back to the organization roles.

`down.sql` removes the tables and everything in them. Once real sales exist, turn the feature off with `CRM_SALES=0` instead.

An organization that has sales cannot be deleted from the database by accident: the link is restricted on purpose.

## Limits

- RUNVAX records money, it does not move it. There is no card payment and no automatic bank match.
- One currency per organization. It is fixed after the first sale.
- Files are kept in the database: 4 MB each, 500 MB per organization.
- PDFs print Latin, Greek and Cyrillic letters. Other scripts are not in the font.
- No stock keeping. `CrmSaleItem` keeps product, unit and quantity, so it can be added later.
- When an invoice becomes overdue the salesperson is told, the customer gets a portal notice, and the automation "Invoice overdue" can send a message. Reminder emails with the PDF are sent by a person.
- Erasing a customer removes their files, messages and portal access. Sales, payments, invoices and receipts stay, including the name printed on them, because a business has to keep its accounts.

## Tests

`tests/crm/sales-money.test.ts` and, against a local database, `tests/integration/crm-sales*.test.ts`, `crm-portal.test.ts` and `crm-tenant-attack.test.ts`.
