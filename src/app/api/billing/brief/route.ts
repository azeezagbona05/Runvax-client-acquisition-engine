import { NextRequest, NextResponse } from 'next/server';
import { briefTarget } from '@/lib/org/briefs';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { getOrCreateTodaysBillingBrief } from '@/lib/billing';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const brief = await getOrCreateTodaysBillingBrief(session.user.id, await briefTarget(req, session.user.id));
  return NextResponse.json({ summary: brief.summary, recommendations: brief.recommendations });
}
