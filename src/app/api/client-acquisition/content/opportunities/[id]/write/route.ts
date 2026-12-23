import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { requireContentAccess } from '@/lib/content/access';
import { enqueue } from '@/lib/content/jobs';
import { presentJob } from '@/lib/content/present-admin';

export const dynamic = 'force-dynamic';

/** POST : queue the writing of this topic. It runs in the background and the article appears in Content Studio. */
export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const a = await requireContentAccess(req, 'content.edit'); if (!a.ok) return a.response;
  const { id } = await ctx.params;
  const opp = await prisma.contentOpportunity.findFirst({ where: { id, orgId: a.orgId, status: { in: ['new', 'briefed'] } } });
  if (!opp) return NextResponse.json({ error: 'Topic not found, or it was already written.' }, { status: 404 });
  const { job, created } = await enqueue(a.orgId, 'generate', opp.id, { opportunityId: opp.id });
  return NextResponse.json({ job: presentJob(job), alreadyQueued: !created }, { status: created ? 202 : 200 });
}
