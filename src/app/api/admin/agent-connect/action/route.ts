import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/adminAuth';
import { runConnectAction, type ConnectAction } from '@/lib/adminConsole/agentConnect';
import { reqMeta } from '@/lib/audit/service';

export const dynamic = 'force-dynamic';
const ACTIONS: ConnectAction[] = ['revoke_api_key', 'disable_webhook', 'pause_whatsapp_deployment'];

/** Body: { action, id, reason, confirm: true }. Audited in the organization's log and the admin log. */
export async function POST(req: NextRequest) {
  const admin = await requireAdmin();
  if (!admin.ok) return admin.response;
  const b = (await req.json().catch(() => null)) as { action?: unknown; id?: unknown; reason?: unknown; confirm?: unknown } | null;
  if (!b || !ACTIONS.includes(b.action as ConnectAction) || typeof b.id !== 'string' || !b.id) return NextResponse.json({ error: 'A valid action and id are required.' }, { status: 400 });
  if (b.confirm !== true) return NextResponse.json({ error: 'Confirmation required.' }, { status: 400 });
  const m = reqMeta(req);
  try {
    const r = await runConnectAction({ action: b.action as ConnectAction, id: b.id.slice(0, 40), reason: typeof b.reason === 'string' ? b.reason : '', adminUserId: admin.userId, adminEmail: admin.email, ip: m.ip, userAgent: m.userAgent, requestId: m.requestId });
    if (r.ok) return NextResponse.json({ ok: true, summary: r.summary });
    return NextResponse.json({ error: r.message, code: r.code }, { status: r.code === 'NOT_FOUND' ? 404 : 400 });
  } catch (e) {
    console.error('[admin agent-connect action]', e);
    return NextResponse.json({ error: 'The change could not be saved.' }, { status: 500 });
  }
}
