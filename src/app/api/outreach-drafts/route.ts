import { NextRequest, NextResponse } from 'next/server';
import { ownerScope } from '@/lib/org/scope';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const drafts = await prisma.outreachDraft.findMany({
    where: { userId: session.user.id, status: 'pending', prospect: (await ownerScope(req, session.user.id)).where },
    orderBy: { createdAt: 'desc' },
    take: 30,
    include: { prospect: { select: { id: true, businessName: true, businessData: true } } },
  });

  return NextResponse.json({ drafts });
}
