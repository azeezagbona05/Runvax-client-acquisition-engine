# CRM sales: products, sales, payments, invoices, receipts, team, commission and customer portal

This extends the CRM in `docs/crm-architecture.md`. It adds to the same customers, people, organizations, notifications, email and audit log. It is not a second CRM.

## Where things are

| Area | Screens | Service code | API |
|---|---|---|---|
| Products, services, units, categories | `/crm/products` | `src/lib/crm/sales/catalogue.ts` | `/api/crm-core/products`, `/catalogue` |
| Sales | `/crm/sales`, `/crm/sales/new`, `/crm/sales/[id]` | `sales.ts`, `money.ts` | `/api/crm-core/sales` |
| Payments, refunds | on the sale; `/crm/payments` | `payments.ts` | `/api/crm-core/sales/[id]/payments`, `/payments` |
| Invoices, receipts, PDF, sending | `/crm/invoices`, `/crm/receipts` | `invoices.ts`, `receipts.ts`, `documents.ts`, `pdf.ts` | `/api/crm-core/invoices`, `/receipts` |
| Credit notes | on the invoice; `/crm/credit-notes/[id]` | `credits.ts` | `/api/crm-core/credit-notes` |
| History of a sale or invoice | on the sale and the invoice | `activity.ts` | `/api/crm-core/sales/[id]/activity` |
| Messages to customers | `/crm/config/documents` | `noticeSettings.ts`, `customerNotices.ts` | sent after the save; swept by `/api/cron/crm-reminders` |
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

**Invoices, credit notes and receipts**
- A sale has one live invoice. "Confirm and issue the invoice" makes both in one step; if the invoice is refused, so is the sale.
- An issued invoice is never rewritten. "Correct it" cancels it, keeps its number, and makes a new draft that names the one it replaces and reads the customer's details again. Payments belong to the sale, so they carry over.
- Changing the due date does not change the paper. The new date is shown beside the printed one.
- A credit note takes an amount off what is still unpaid. Money that was already paid goes back as a refund. Both need the permission to refund.
- Left to pay = total − credit notes − confirmed payments. The server works it out; an amount from the browser is never used for it.
- Each confirmed payment gets one receipt, for that payment only, with what was paid before and what was left on that day. The database allows one receipt per payment. An administrator can turn the automatic receipt off and make them by hand.

**Messages to customers**
- Each organization chooses, for each event, the portal, email, WhatsApp or Telegram. Until it does, messages only show in the portal.
- A message is saved in the same transaction as the thing it is about and sent afterwards. Its key allows it once per channel, however often a request is repeated.
- "Sent" means the mail or messaging service accepted it. RUNVAX does not know whether it was read.
- A service that is down is tried four times. A message that may already have gone is marked as unsure and is not repeated.
- It is checked again just before sending: an invoice that was paid or cancelled, or a customer who asked not to be contacted, gets nothing.
- WhatsApp and Telegram reach only customers who wrote first; WhatsApp only within 24 hours of their last message.
- One payment brings one message, not one for the payment and another for its receipt.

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
- The product catalogue is hidden until an administrator turns it on, and a single product can be left out.
- Access is checked on every request, so removing it works at once. Opening a document is written to the audit log.

## Database

Four migrations, all new tables only: `73_crm_catalogue`, `74_crm_sales`, `75_crm_commissions`, `76_crm_portal`. Each has a `down.sql`. No existing table or row is changed.

Apply them before the code is deployed:

```
DATABASE_URL=… node scripts/apply-v2-migration.js --only=73,74,75,76
```

Take a backup first. Until the tables exist the CRM falls back to the organization roles.

`down.sql` removes the tables and everything in them. Once real sales exist, turn the feature off with `CRM_SALES=0` instead.

`77_crm_sales_workflow` adds two tables (`CrmCreditNote`, `CrmCustomerNotice`) and columns with defaults on `CrmSalesSettings`, `CrmProduct`, `CrmSale` and `CrmInvoice`. No row is rewritten and the earlier code keeps working with it. It needs 73 to 76, and has to be there before the code that uses it:

```
DATABASE_URL=… node scripts/apply-v2-migration.js --only=77
```

An organization that has sales cannot be deleted from the database by accident: the link is restricted on purpose.

## Limits

- RUNVAX records money, it does not move it. There is no card payment and no automatic bank match, so "confirmed" always means that somebody allowed to do so confirmed it. A screenshot or a customer's word never confirms a payment.
- A payment belongs to one sale and cannot be more than is left to pay. There is no customer credit balance.
- "Nearly due", "overdue" and repeated attempts depend on `/api/cron/crm-reminders` running every 15 minutes.
- One currency per organization. It is fixed after the first sale.
- Files are kept in the database: 4 MB each, 500 MB per organization.
- PDFs print Latin, Greek and Cyrillic letters. Other scripts are not in the font.
- No stock keeping. `CrmSaleItem` keeps product, unit and quantity, so it can be added later.
- When an invoice becomes overdue the salesperson is told once, the customer is told by the channels the organization chose, and the automation "Invoice overdue" can run. "Send a reminder" is still there for a person to use.
- In the reports, sold is shown before credit notes, and invoiced leaves out cancelled invoices. Credited is a figure of its own.
- Erasing a customer removes their files, messages and portal access. Sales, payments, invoices and receipts stay, including the name printed on them, because a business has to keep its accounts.

## Tests

`tests/crm/sales-money.test.ts` and, against a local database, `tests/integration/crm-sales*.test.ts` (`crm-sales-workflow.test.ts` follows one sale from the customer to the receipt in the portal), `crm-portal.test.ts` and `crm-tenant-attack.test.ts`.
