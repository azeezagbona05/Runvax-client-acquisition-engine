import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { requireContentAccess } from '@/lib/content/access';
import { reviewPost } from '@/lib/content/reviewPost';

export const dynamic = 'force-dynamic';

/** POST : run the quality review on this article now (no AI, no cost). The verdict is saved on the article. */
export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const a = await requireContentAccess(req, 'content.edit'); if (!a.ok) return a.response;
  const { id } = await ctx.params;
  const post = await prisma.blogPost.findFirst({ where: { id, orgId: a.orgId }, select: { id: true } });
  if (!post) return NextResponse.json({ error: 'Article not found.' }, { status: 404 });
  return NextResponse.json({ report: await reviewPost(a.orgId, id, a.userId) });
}
