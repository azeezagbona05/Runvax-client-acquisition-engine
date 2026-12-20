import { NextRequest, NextResponse } from 'next/server';
import { requireOrg } from '@/lib/org/context';
import type { Role } from '@/lib/org/roles';
import { studioEnabled } from './flag';

export interface StudioActor { orgId: string; userId: string; role: Role }
/** Studio route wrapper: feature flag, signed-in verified org member with at least `minRole`. The organization is always the server-resolved one. */
export async function studioRoute(req: NextRequest, minRole: Role, fn: (a: StudioActor) => Promise<NextResponse | Response>): Promise<NextResponse | Response> {
  if (!studioEnabled()) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const g = await requireOrg(req, { minRole });
  if (!g.ok) return g.response;
  try { return await fn({ orgId: g.ctx.orgId, userId: g.ctx.userId, role: g.ctx.role }); }
  catch (e) { console.error('[studio]', e instanceof Error ? e.message.slice(0, 200) : 'error'); return NextResponse.json({ error: 'Something went wrong.' }, { status: 500 }); }
}
export const readBody = async (req: NextRequest): Promise<Record<string, unknown>> => { try { const b = await req.json(); return b && typeof b === 'object' ? b : {}; } catch { return {}; } };
