import { headers } from 'next/headers';
import { NextRequest } from 'next/server';
import { getAppToken as getToken } from '@/lib/session';
import { requireOrg } from '@/lib/org/context';
import { atLeast } from '@/lib/org/roles';
import { listMembers } from '@/lib/org/members';
import type { HomeInitial } from '@/components/crm/HomeView';
import type { LeadsInitial } from '@/components/crm/LeadsView';
import { resolveAccess } from '../sales/access';
import { crmCoreEnabled } from './flag';
import { firstCustomerGuide } from './firstCustomer';
import { overview } from './overview';
import { listLeads, type Actor } from './service';
import { getSetup } from './setup';

/**
 * What a CRM screen needs for its first paint, read while the page is drawn. It asks the same questions as the API routes, behind the same
 * guard. Anything short of a clean answer returns nothing, and the screen fetches for itself and shows the usual message.
 */
async function read<T>(load: (a: Actor, req: NextRequest) => Promise<T>): Promise<T | undefined> {
  if (!crmCoreEnabled()) return undefined;
  const req = new NextRequest('http://internal/crm', { headers: new Headers(headers()) });
  try {
    const g = await requireOrg(req, { minRole: 'viewer' });
    if (!g.ok) return undefined;
    return await load({ orgId: g.ctx.orgId, userId: g.ctx.userId, role: g.ctx.role, access: await resolveAccess(g.ctx.orgId, g.ctx.userId, g.ctx.role) }, req);
  } catch (e) {
    console.error('[crm-first-paint]', e instanceof Error ? e.message.slice(0, 200) : 'error');
    return undefined;
  }
}
/** Dates as strings, as the API sends them. */
const asSent = <T>(v: unknown) => JSON.parse(JSON.stringify(v)) as T;
const stamp = () => `${Date.now()}-${Math.random()}`;

export const crmHome = () => read<HomeInitial>(async (a, req) => {
  const [data, setup, token, guide] = await Promise.all([overview(a, { preset: '30d' }), getSetup(a), getToken({ req }), firstCustomerGuide(a)]);
  return {
    stamp: stamp(), orgId: a.orgId, first: typeof token?.name === 'string' ? token.name.split(' ')[0] : '',
    data: asSent<HomeInitial['data']>(data), terms: setup.terms, source: setup.labels.source, guide,
  };
});

/** The first hundred leads, newest first, with the filters the address asks for. */
export const crmLeads = (q: { status?: string; source?: string }) => read<LeadsInitial>(async (a) => {
  const [data, setup, members] = await Promise.all([
    listLeads(a, { status: q.status, source: q.source, sort: 'newest', limit: 100, offset: 0 }),
    getSetup(a),
    atLeast(a.role, 'agent') ? listMembers(a.orgId) : [], // viewers are refused the list, so they get an empty one
  ]);
  return { stamp: stamp(), orgId: a.orgId, data: asSent<LeadsInitial['data']>(data), members: asSent<LeadsInitial['members']>(members), status: setup.labels.status, source: setup.labels.source };
});
