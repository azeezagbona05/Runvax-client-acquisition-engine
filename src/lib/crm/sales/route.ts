import { NextRequest, NextResponse } from 'next/server';
import { crmRoute } from '../core/route';
import { CrmError, type Actor } from '../core/service';
import { crmSalesEnabled } from './flag';
import { ROLE_DEFAULTS, type Permission } from './permissions';

/** Checked on the server for every request; hiding a button is only a courtesy. */
export const may = (a: Actor, p: Permission): boolean => (a.access ? a.access.perms.has(p) : ROLE_DEFAULTS[a.role].perms.includes(p));
const REFUSAL: Partial<Record<Permission, string>> = {
  'payments.record': 'Your role cannot record payments.', 'payments.confirm': 'Your role cannot confirm payments.', 'payments.refund': 'Your role cannot refund or reverse payments.',
  'invoices.manage': 'Your role cannot work with invoices.', 'receipts.issue': 'Your role cannot issue receipts.', 'sales.discount': 'Your role cannot change prices or give discounts.',
  'sales.cancel': 'Your role cannot cancel sales.', 'portal.manage': 'Your role cannot manage customer portal access.',
};
export function need(a: Actor, p: Permission) { if (!may(a, p)) throw new CrmError(403, REFUSAL[p] ?? 'Your role cannot do that.'); }
export const adminOnly = (a: Actor, what = 'change this') => { if (a.role !== 'owner' && a.role !== 'admin') throw new CrmError(403, `Only an owner or administrator can ${what}.`); };

/** A sales route: signed in, a member of the organization the server resolved, and holding `perm` when one is named. */
export const salesRoute = (req: NextRequest, perm: Permission | null, fn: (a: Actor) => Promise<NextResponse | Response>) =>
  crmSalesEnabled() ? crmRoute(req, 'viewer', async (a) => { if (perm) need(a, perm); return fn(a); }) : Promise.resolve(NextResponse.json({ error: 'Not found' }, { status: 404 }));
