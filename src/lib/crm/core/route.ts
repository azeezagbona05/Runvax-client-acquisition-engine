import { NextRequest, NextResponse } from 'next/server';
import { requireOrg } from '@/lib/org/context';
import type { Role } from '@/lib/org/roles';
import { CrmError, type Actor } from './service';

import { resolveAccess } from '../sales/access';
import { crmCoreEnabled } from './flag';
export { crmCoreEnabled };

/** Run a CRM route: feature flag, signed-in org member with at least `minRole`, and CrmError → clean JSON status. The organization is always the server-resolved one. */
export async function crmRoute(req: NextRequest, minRole: Role, fn: (a: Actor) => Promise<NextResponse | Response>): Promise<NextResponse | Response> {
  if (!crmCoreEnabled()) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const g = await requireOrg(req, { minRole });
  if (!g.ok) return g.response;
  const { orgId, userId, role } = g.ctx;
  try { return await fn({ orgId, userId, role, access: await resolveAccess(orgId, userId, role) }); }
  catch (e) {
    if (e instanceof CrmError) return NextResponse.json({ error: e.message, ...(e.code ? { code: e.code } : {}) }, { status: e.status });
    console.error('[crm-core]', e instanceof Error ? e.message.slice(0, 200) : 'error');
    return NextResponse.json({ error: 'Something went wrong.' }, { status: 500 });
  }
}
export const body = async (req: NextRequest): Promise<Record<string, unknown>> => { try { const b = await req.json(); return b && typeof b === 'object' ? b : {}; } catch { return {}; } };
/** A query-string number, or the default when it is missing, blank, negative or not a number (Number(null) is 0, so absence is checked first). */
export const num = (v: string | null, d: number) => { if (v === null || v.trim() === '') return d; const n = Number(v); return Number.isFinite(n) && n >= 0 ? n : d; };
