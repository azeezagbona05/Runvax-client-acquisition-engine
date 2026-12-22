import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { requireContentAccess } from '@/lib/content/access';
import { createPost, FULL } from '@/lib/content/posts';
import { STATUSES, isStatus } from '@/lib/content/lifecycle';
import { presentStudioPost } from '@/lib/content/studio';
import { orgAgent } from '@/lib/content/mode';

export const dynamic = 'force-dynamic';

/** GET ?status=&q=&page= : the organization's articles in every state, with a count per state. */
export async function GET(req: NextRequest) {
  const a = await requireContentAccess(req, 'content.read'); if (!a.ok) return a.response;
  const sp = new URL(req.url).searchParams;
  const status = sp.get('status'); const q = (sp.get('q') ?? '').trim().slice(0, 100); const page = Math.max(1, Math.floor(Number(sp.get('page'))) || 1);
  if (status && !isStatus(status)) return NextResponse.json({ error: 'Unknown status.' }, { status: 400 });
  const where = { orgId: a.orgId, ...(status ? { status } : {}), ...(q ? { OR: [{ title: { contains: q } }, { excerpt: { contains: q } }] } : {}) };
  const [rows, total, grouped] = await Promise.all([
    prisma.blogPost.findMany({ where, orderBy: { updatedAt: 'desc' }, skip: (page - 1) * 25, take: 25, include: FULL }),
    prisma.blogPost.count({ where }),
    prisma.blogPost.groupBy({ by: ['status'], where: { orgId: a.orgId }, _count: { _all: true } }),
  ]);
  const counts = Object.fromEntries(STATUSES.map((s) => [s, grouped.find((g) => g.status === s)?._count._all ?? 0]));
  return NextResponse.json({ posts: rows.map((p) => presentStudioPost(p, false)), total, page, pages: Math.max(1, Math.ceil(total / 25)), counts });
}

/** POST : a person writes an article by hand. It starts as a draft. */
export async function POST(req: NextRequest) {
  const a = await requireContentAccess(req, 'content.edit'); if (!a.ok) return a.response;
  const r = await createPost(a.orgId, a.userId, await req.json().catch(() => ({})), (await orgAgent(a.orgId))?.id);
  if ('error' in r) return NextResponse.json({ error: r.error }, { status: 400 });
  const full = await prisma.blogPost.findUniqueOrThrow({ where: { id: r.post.id }, include: FULL });
  return NextResponse.json({ post: presentStudioPost(full, true) }, { status: 201 });
}
