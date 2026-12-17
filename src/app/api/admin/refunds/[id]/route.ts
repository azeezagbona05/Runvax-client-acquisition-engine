import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { isAdminSession } from '@/lib/adminSessionShared';
import { decideRefund } from '@/lib/billing/refunds';
import { isRefundDecision } from '@/lib/billing/policy';

export const dynamic = 'force-dynamic';

/** Admin: record the review decision. Body: { decision: 'keep_access' | 'revoke_access', note?: string }. Repeating the same decision is a no-op; a different one is refused. */
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const session = await getServerSession(authOptions);
  if (!isAdminSession(session)) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  const body = (await req.json().catch(() => ({}))) as { decision?: string; note?: string };
  if (!isRefundDecision(body.decision)) return NextResponse.json({ error: 'decision must be keep_access or revoke_access' }, { status: 400 });
  const r = await decideRefund(params.id, { decision: body.decision, note: body.note, adminEmail: session.user.email });
  if (!r.ok) return NextResponse.json({ error: r.message }, { status: r.code === 'NOT_FOUND' ? 404 : 409 });
  return NextResponse.json(r);
}
