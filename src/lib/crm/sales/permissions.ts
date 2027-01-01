/**
 * What each person may do with products, sales, money and customer access. Pure, so the server, the screens and the tests read one table.
 * The organization role (owner, admin, manager, agent, viewer) still governs the rest of RUNVAX; this adds to it for the sales screens only.
 */
import type { Role } from '@/lib/org/roles';

export const PERMISSIONS = {
  'products.view': { group: 'Products', label: 'See products and prices' },
  'products.manage': { group: 'Products', label: 'Add and change products, units and categories' },
  'products.cost': { group: 'Products', label: 'See cost prices' },
  'sales.view': { group: 'Sales', label: 'See sales (their own, their team’s or all, as set above)' },
  'sales.create': { group: 'Sales', label: 'Record sales and change the ones they can see' },
  'sales.discount': { group: 'Sales', label: 'Give discounts and change the price of a product' },
  'sales.cancel': { group: 'Sales', label: 'Cancel sales' },
  'payments.record': { group: 'Money', label: 'Record payments' },
  'payments.confirm': { group: 'Money', label: 'Confirm that a payment was received' },
  'payments.refund': { group: 'Money', label: 'Refund and reverse payments' },
  'invoices.manage': { group: 'Money', label: 'Create, send and cancel invoices' },
  'receipts.issue': { group: 'Money', label: 'Issue and send receipts' },
  'reports.sales': { group: 'Reports', label: 'See the sales reports' },
  'commissions.view': { group: 'Reports', label: 'See other people’s commission' },
  'commissions.manage': { group: 'Reports', label: 'Set commission rules, approve commission and mark it paid' },
  'portal.manage': { group: 'Customers', label: 'Invite customers to the portal, share documents and answer them' },
} as const;
export type Permission = keyof typeof PERMISSIONS;
export const ALL_PERMISSIONS = Object.keys(PERMISSIONS) as Permission[];
export const isPermission = (v: unknown): v is Permission => typeof v === 'string' && Object.prototype.hasOwnProperty.call(PERMISSIONS, v);

export const SCOPES = ['own', 'team', 'all'] as const;
export type Scope = (typeof SCOPES)[number];
export const SCOPE_LABEL: Record<Scope, string> = { own: 'Their own customers and sales', team: 'Their own and those of people who report to them', all: 'Every customer and sale' };

const SELL: Permission[] = ['products.view', 'sales.view', 'sales.create'];
const MANAGE: Permission[] = [...SELL, 'products.manage', 'sales.discount', 'sales.cancel', 'invoices.manage', 'reports.sales', 'commissions.view', 'portal.manage'];
const LOOK: Permission[] = ['products.view', 'sales.view'];

/** What an organization role gives when nobody has chosen a sales role for the person. */
export const ROLE_DEFAULTS: Record<Role, { perms: Permission[]; scope: Scope }> = {
  viewer: { perms: LOOK, scope: 'own' }, agent: { perms: SELL, scope: 'own' }, manager: { perms: MANAGE, scope: 'all' },
  admin: { perms: ALL_PERMISSIONS, scope: 'all' }, owner: { perms: ALL_PERMISSIONS, scope: 'all' },
};

/** Ready-made sales roles. `base` is the organization role the person gets with it: a finance person can read customers, but changes only money records. */
export interface SalesRole { key: string; name: string; hint: string; base: 'viewer' | 'agent'; scope: Scope; perms: Permission[] }
export const BUILT_IN: SalesRole[] = [
  { key: 'team_lead', name: 'Team lead', hint: 'Sells, and looks after the customers and sales of the people who report to them.', base: 'agent', scope: 'team', perms: [...SELL, 'sales.discount', 'reports.sales', 'commissions.view', 'portal.manage'] },
  { key: 'finance', name: 'Finance', hint: 'Invoices, payments, receipts and financial reports for every customer. Cannot change customers, leads or what was sold.', base: 'viewer', scope: 'all', perms: [...LOOK, 'products.cost', 'payments.record', 'payments.confirm', 'payments.refund', 'invoices.manage', 'receipts.issue', 'reports.sales', 'commissions.view'] },
];
export const builtIn = (key: string | null | undefined) => BUILT_IN.find((r) => r.key === key) ?? null;

/** Organization roles under the names a sales team uses. */
export const BASE_ROLES: { role: Role; name: string; hint: string }[] = [
  { role: 'owner', name: 'Owner', hint: 'Everything, including closing the organization.' },
  { role: 'admin', name: 'Administrator', hint: 'Full CRM access: team, products, money, settings and reports.' },
  { role: 'manager', name: 'Sales manager', hint: 'Sees every customer and sale, assigns work, manages products and invoices. Does not record payments.' },
  { role: 'agent', name: 'Sales representative', hint: 'Works with their own customers and records their own sales.' },
  { role: 'viewer', name: 'View only', hint: 'Can look, but not change anything.' },
];

/** Nobody can hand out more than they hold: a role is only as wide as the person making it. */
export const within = (wanted: Iterable<Permission>, held: ReadonlySet<Permission>) => Array.from(wanted).every((p) => held.has(p));
