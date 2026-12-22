import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { requireContentAccess } from '@/lib/content/access';
import { presentJob } from '@/lib/content/present-admin';

export const dynamic = 'force-dynamic';

/** The organization's recent background jobs: what is waiting, running, done or failed, and why. */
export async function GET(req: NextRequest) {
  const a = await requireContentAccess(req, 'content.read'); if (!a.ok) return a.response;
  const rows = await prisma.contentJob.findMany({ where: { orgId: a.orgId }, orderBy: { createdAt: 'desc' }, take: 30 });
  return NextResponse.json({ jobs: rows.map(presentJob) });
}
