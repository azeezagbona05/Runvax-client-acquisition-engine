import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { requireContentAccess } from '@/lib/content/access';
import { flush } from '@/lib/content/webhooks';
import { FULL, updatePost } from '@/lib/content/posts';
import { presentStudioPost } from '@/lib/content/studio';

export const dynamic = 'force-dynamic';
type Ctx = { params: Promise<{ id: string }> };

export async function GET(req: NextRequest, ctx: Ctx) {
  const a = await requireContentAccess(req, 'content.read'); if (!a.ok) return a.response;
  const { id } = await ctx.params;
  const p = await prisma.blogPost.findFirst({ where: { id, orgId: a.orgId }, include: FULL });
  return p ? NextResponse.json({ post: presentStudioPost(p, true) }) : NextResponse.json({ error: 'Article not found.' }, { status: 404 });
}

/** PATCH : edit fields. Editing the words of an approved or scheduled article sends it back to draft. */
export async function PATCH(req: NextRequest, ctx: Ctx) {
  const a = await requireContentAccess(req, 'content.edit'); if (!a.ok) return a.response;
  const { id } = await ctx.params;
  const r = await updatePost(a.orgId, id, a.userId, await req.json().catch(() => ({})));
  if ('error' in r) return NextResponse.json({ error: r.error }, { status: r.status });
  await flush(a.orgId);
  const full = await prisma.blogPost.findUniqueOrThrow({ where: { id: r.post.id }, include: FULL });
  return NextResponse.json({ post: presentStudioPost(full, true) });
}
