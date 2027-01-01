import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { CrmError, maySeeContact } from '@/lib/crm/core/service';
import { listProducts } from '@/lib/crm/sales/catalogue';
import { listInvoices } from '@/lib/crm/sales/invoices';
import { salesReport } from '@/lib/crm/sales/reports';
import { listSales } from '@/lib/crm/sales/sales';
import { defineTool } from '../registry';
import { names, NOTICE, person } from './crm';

/** Products, sales and money: reading only. Recording money stays with a person in RUNVAX. Permissions and "own records only" are the same as on the screens. */
const nul = <T extends z.ZodType>(t: T) => t.nullable();
const page = { limit: z.number().int().min(1).max(50).default(20).describe('How many to return (up to 50).'), offset: z.number().int().min(0).max(10_000).default(0).describe('How many to skip, for the next page.') };
const iso = (d: Date | null) => (d ? d.toISOString() : null);

export const salesTools = [
  defineTool({
    name: 'list_products', title: 'List products and services', scope: 'crm:read', level: 'read', minRole: 'viewer',
    description: 'What the organization sells: products and services with their price, unit and code (SKU). Prices are text so no digits are lost.',
    input: { query: z.string().max(100).optional(), kind: z.enum(['product', 'service']).optional(), ...page },
    output: { total: z.number(), currency: z.string(), products: z.array(z.object({ product_id: z.string(), name: z.string(), kind: z.string(), sku: nul(z.string()), category: nul(z.string()), unit: z.string(), price: z.string(), description: nul(z.string()) })) },
    async run(a, { actor }) {
      const r = await listProducts(actor, { q: a.query, kind: a.kind, limit: a.limit, offset: a.offset });
      return { total: r.total, currency: r.currency, products: r.products.map((p) => ({ product_id: p.id, name: p.name, kind: p.kind, sku: p.sku, category: p.category?.name ?? null, unit: p.unit.name, price: p.price, description: p.description?.slice(0, 300) ?? null })) };
    },
  }),
  defineTool({
    name: 'list_sales', title: 'List sales', scope: 'crm:read', level: 'read', minRole: 'viewer',
    description: 'Recorded sales with their total, what has been paid and what is still owed. Use status "owing" for sales with money outstanding. Amounts are text in the given currency.',
    input: { query: z.string().max(100).optional().describe('A sale number, customer or product.'), status: z.enum(['draft', 'pending', 'confirmed', 'partially_paid', 'paid', 'refunded', 'cancelled', 'owing']).optional(), customer_id: z.string().max(40).optional(), ...page },
    output: { total: z.number(), sales: z.array(z.object({ sale_id: z.string(), number: z.string(), customer_id: nul(z.string()), customer: z.string(), date: nul(z.string()), status: z.string(), items: z.string(), currency: z.string(), total: z.string(), paid: z.string(), outstanding: z.string(), salesperson: nul(person) })), notice: z.string() },
    async run(a, { actor }) {
      // An id that is not theirs is an error, as in every other tool, rather than an empty list that looks like an answer.
      if (a.customer_id && (!(await prisma.crmContact.count({ where: { id: a.customer_id, orgId: actor.orgId } })) || !(await maySeeContact(actor, a.customer_id)))) throw new CrmError(404, 'Customer not found.');
      const r = await listSales(actor, { q: a.query, status: a.status, contactId: a.customer_id, limit: a.limit, offset: a.offset }), n = await names(actor.orgId, r.sales.map((s) => s.salespersonId));
      return { total: r.total, sales: r.sales.map((s) => ({ sale_id: s.id, number: s.number, customer_id: s.contactId, customer: s.customerName, date: iso(s.saleDate), status: s.state, items: s.what, currency: s.currency, total: s.total, paid: s.paid, outstanding: s.outstanding, salesperson: n(s.salespersonId) })), notice: NOTICE };
    },
  }),
  defineTool({
    name: 'list_invoices', title: 'List invoices', scope: 'crm:read', level: 'read', minRole: 'viewer',
    description: 'Customer invoices with their due date and what is still owed. Use status "overdue" to find the ones that are late, or "open" for every unpaid one.',
    input: { query: z.string().max(100).optional().describe('An invoice number, sale number or customer.'), status: z.enum(['draft', 'issued', 'partially_paid', 'paid', 'overdue', 'refunded', 'cancelled', 'open']).optional(), ...page },
    output: { total: z.number(), overdue: z.number(), invoices: z.array(z.object({ invoice_id: z.string(), number: nul(z.string()), customer_id: nul(z.string()), customer: z.string(), sale: z.string(), status: z.string(), issued: nul(z.string()), due: nul(z.string()), currency: z.string(), total: z.string(), outstanding: z.string() })), notice: z.string() },
    async run(a, { actor }) {
      const r = await listInvoices(actor, { q: a.query, state: a.status, limit: a.limit, offset: a.offset });
      return { total: r.total, overdue: r.overdue, invoices: r.invoices.map((i) => ({ invoice_id: i.id, number: i.number, customer_id: i.contactId, customer: i.customerName, sale: i.saleNumber, status: i.state, issued: iso(i.issuedAt), due: iso(i.dueAt), currency: i.currency, total: i.total, outstanding: i.outstanding })), notice: NOTICE };
    },
  }),
  defineTool({
    name: 'get_sales_report', title: 'Get the sales figures', scope: 'crm:read', level: 'read', minRole: 'viewer',
    description: 'Sales figures for a period, counted from records: sold (confirmed sales), collected (money received), refunded, and outstanding (owed today). These are four different amounts; do not add them together. Includes best sellers and, when the person may see it, each salesperson.',
    input: { period: z.enum(['today', 'week', 'month', 'quarter', 'year', '7d', '30d', '90d', 'last_month']).default('month') },
    output: { from: z.string(), to: z.string(), currency: z.string(), sales: z.number(), sold: z.string(), collected: z.string(), refunded: z.string(), outstanding_now: z.string(), overdue_invoices: z.number(), best_sellers: z.array(z.object({ name: z.string(), quantity: z.string(), sold: z.string() })), people: nul(z.array(z.object({ name: z.string(), sales: z.number(), sold: z.string(), collected: z.string() }))) },
    async run(a, { actor }) {
      const r = await salesReport(actor, { preset: a.period }), t = r.totals;
      return { from: r.range.from, to: r.range.to, currency: r.currency, sales: t.sales, sold: t.sold, collected: t.collected, refunded: t.refunded, outstanding_now: t.outstanding, overdue_invoices: t.overdue, best_sellers: r.products.slice(0, 10).map((p) => ({ name: p.name, quantity: p.quantity, sold: p.sold })), people: r.people?.map((p) => ({ name: p.name, sales: p.sales, sold: p.sold, collected: p.collected })) ?? null };
    },
  }),
];
