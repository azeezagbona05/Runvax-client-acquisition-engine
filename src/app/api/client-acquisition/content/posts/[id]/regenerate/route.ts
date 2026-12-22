import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { requireContentAccess } from '@/lib/content/access';
import { enqueue } from '@/lib/content/jobs';
import { presentJob } from '@/lib/content/present-admin';

export const dynamic = 'force-dynamic';

/** POST : have the agent write this article again. Only for an AI article that failed or was returned for revision: it replaces the text. */
export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const a = await requireContentAccess(req, 'content.edit'); if (!a.ok) return a.response;
  const { id } = await ctx.params;
  const post = await prisma.blogPost.findFirst({ where: { id, orgId: a.orgId, source: 'ai', status: { in: ['failed', 'draft'] } } });
  const opp = post ? await prisma.contentOpportunity.findFirst({ where: { orgId: a.orgId, postId: post.id } }) : null;
  if (!post || !opp) return NextResponse.json({ error: 'Only an AI-written draft that failed or was returned for revision can be written again.' }, { status: 409 });
  await prisma.contentOpportunity.update({ where: { id: opp.id }, data: { status: opp.brief ? 'briefed' : 'new' } });
  const { job, created } = await enqueue(a.orgId, 'generate', opp.id, { opportunityId: opp.id });
  return NextResponse.json({ job: presentJob(job), alreadyQueued: !created }, { status: created ? 202 : 200 });
}
