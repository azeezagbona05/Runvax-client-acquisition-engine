import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { isAdminSession } from '@/lib/adminSessionShared';
import { prisma } from '@/lib/prisma';

export const dynamic = 'force-dynamic';

/** Admin: refunds waiting for (or past) a review decision. ?review=pending_review|decided */
export async function GET(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!isAdminSession(session)) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  const review = req.nextUrl.searchParams.get('review');
  const refunds = await prisma.paymentRefund.findMany({ where: review ? { reviewStatus: review } : {}, orderBy: { createdAt: 'desc' }, take: 100 });
  return NextResponse.json({ refunds });
}
