import { headers } from 'next/headers';
import { NextRequest } from 'next/server';
import { getToken } from 'next-auth/jwt';
import { requireOrg } from '@/lib/org/context';
import type { HomeInitial } from '@/components/crm/HomeView';
import { crmCoreEnabled } from './flag';
import { overview } from './overview';
import { getSetup } from './setup';

/**
 * The CRM home, read while the page is drawn. It asks the same questions as the two API routes, behind the same guard.
 * Anything short of a clean answer returns nothing, and the screen fetches for itself and shows the usual message.
 */
export async function crmHome(): Promise<HomeInitial | undefined> {
  if (!crmCoreEnabled()) return undefined;
  const req = new NextRequest('http://internal/crm', { headers: new Headers(headers()) });
  try {
    const g = await requireOrg(req, { minRole: 'viewer' });
    if (!g.ok) return undefined;
    const a = { orgId: g.ctx.orgId, userId: g.ctx.userId, role: g.ctx.role };
    const [data, setup, token] = await Promise.all([overview(a, { preset: '30d' }), getSetup(a), getToken({ req })]);
    return {
      stamp: `${Date.now()}-${Math.random()}`, orgId: a.orgId,
      first: typeof token?.name === 'string' ? token.name.split(' ')[0] : '',
      data: JSON.parse(JSON.stringify(data)) as HomeInitial['data'], // dates as strings, as the API sends them
      terms: setup.terms, source: setup.labels.source,
    };
  } catch (e) {
    console.error('[crm-home]', e instanceof Error ? e.message.slice(0, 200) : 'error');
    return undefined;
  }
}
