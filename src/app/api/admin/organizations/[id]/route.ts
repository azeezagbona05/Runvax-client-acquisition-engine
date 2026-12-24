import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/adminAuth';
import { getOrganization, setOrganizationStatus } from '@/lib/adminConsole/organizations';
import { reqMeta } from '@/lib/audit/service';

export const dynamic = 'force-dynamic';

export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  const admin = await requireAdmin();
  if (!admin.ok) return admin.response;
  try {
    const org = await getOrganization(params.id);
    return org ? NextResponse.json(org) : NextResponse.json({ error: 'Not found' }, { status: 404 });
  } catch (e) {
    console.error('[admin organization]', e);
    return NextResponse.json({ error: 'Could not load the organization.' }, { status: 500 });
  }
}

/** Suspend or reactivate. Body: { action: 'suspend' | 'reactivate', reason: string, confirm: true }. Audited; nothing is deleted. */
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const admin = await requireAdmin();
  if (!admin.ok) return admin.response;
  const body = (await req.json().catch(() => null)) as { action?: unknown; reason?: unknown; confirm?: unknown } | null;
  if (!body || (body.action !== 'suspend' && body.action !== 'reactivate')) return NextResponse.json({ error: 'action must be suspend or reactivate.' }, { status: 400 });
  if (body.confirm !== true) return NextResponse.json({ error: 'Confirmation required.' }, { status: 400 });
  const m = reqMeta(req);
  try {
    const r = await setOrganizationStatus({ orgId: params.id, action: body.action, reason: typeof body.reason === 'string' ? body.reason : '', adminUserId: admin.userId, adminEmail: admin.email, ip: m.ip, userAgent: m.userAgent, requestId: m.requestId });
    if (r.ok) return NextResponse.json({ ok: true, status: r.status });
    return NextResponse.json({ error: r.message, code: r.code }, { status: r.code === 'NOT_FOUND' ? 404 : 400 });
  } catch (e) {
    console.error('[admin organization action]', e);
    return NextResponse.json({ error: 'The change could not be saved.' }, { status: 500 });
  }
}
