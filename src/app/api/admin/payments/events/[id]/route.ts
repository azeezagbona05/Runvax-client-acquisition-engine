import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { isAdminSession } from '@/lib/adminSessionShared';
import { prisma } from '@/lib/prisma';
import { processPaymentEvent } from '@/lib/billing/process';

export const dynamic = 'force-dynamic';

/**
 * Admin replay of a failed / dead / ignored event. Body: { override?: boolean } — `override` accepts a charge that was held for an amount
 * mismatch after a human has looked at it. Replaying a processed event is a harmless no-op.
 */
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const session = await getServerSession(authOptions);
  if (!isAdminSession(session)) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

  const body = (await req.json().catch(() => ({}))) as { override?: boolean };
  const ev = await prisma.paymentEvent.findUnique({ where: { id: params.id }, select: { id: true, status: true } });
  if (!ev) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  if (ev.status === 'processed') return NextResponse.json({ ok: true, outcome: 'processed', note: 'already_applied' });

  // Re-open a terminal event so it can be claimed again.
  await prisma.paymentEvent.updateMany({ where: { id: ev.id, status: { in: ['failed', 'dead', 'ignored'] } }, data: { status: 'failed', attempts: 0, lockedUntil: null } });
  await prisma.adminAuditLog.create({ data: { actorEmail: session.user.email, action: 'payment_event_replay', title: `Replayed payment event ${ev.id}${body.override ? ' (override)' : ''}` } });
  const r = await processPaymentEvent(ev.id, { override: body.override === true });
  return NextResponse.json({ ok: r.outcome === 'processed' || r.outcome === 'ignored', ...r });
}
