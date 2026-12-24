import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/adminAuth';
import { setUserSuspended } from '@/lib/adminConsole/users';

export const dynamic = 'force-dynamic';

/** Audited suspend / reactivate. Body: { action: 'suspend' | 'reactivate', reason, confirm: true }. */
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const admin = await requireAdmin();
  if (!admin.ok) return admin.response;
  const b = (await req.json().catch(() => null)) as { action?: unknown; reason?: unknown; confirm?: unknown } | null;
  if (!b || (b.action !== 'suspend' && b.action !== 'reactivate')) return NextResponse.json({ error: 'action must be suspend or reactivate.' }, { status: 400 });
  if (b.confirm !== true) return NextResponse.json({ error: 'Confirmation required.' }, { status: 400 });
  try {
    const r = await setUserSuspended({ userId: params.id, suspend: b.action === 'suspend', reason: typeof b.reason === 'string' ? b.reason : '', adminUserId: admin.userId, adminEmail: admin.email });
    if (r.ok) return NextResponse.json({ ok: true, isSuspended: r.isSuspended });
    return NextResponse.json({ error: r.message, code: r.code }, { status: r.code === 'NOT_FOUND' ? 404 : r.code === 'PROTECTED' ? 403 : 400 });
  } catch (e) {
    console.error('[admin user status]', e);
    return NextResponse.json({ error: 'The change could not be saved.' }, { status: 500 });
  }
}
