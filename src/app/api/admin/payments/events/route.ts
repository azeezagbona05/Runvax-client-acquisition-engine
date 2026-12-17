import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { isAdminSession } from '@/lib/adminSessionShared';
import { prisma } from '@/lib/prisma';

export const dynamic = 'force-dynamic';

/** Admin: the payment event inbox (newest first). Filter with ?status=failed|dead|ignored|processed|received. */
export async function GET(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!isAdminSession(session)) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  const status = req.nextUrl.searchParams.get('status');
  const events = await prisma.paymentEvent.findMany({
    where: status ? { status } : {},
    orderBy: { receivedAt: 'desc' }, take: 100,
    select: { id: true, eventType: true, reference: true, userId: true, source: true, status: true, attempts: true, note: true, receivedAt: true, processedAt: true },
  });
  return NextResponse.json({ events });
}
