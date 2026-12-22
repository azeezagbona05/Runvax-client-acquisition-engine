import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { requireContentAccess } from '@/lib/content/access';

export const dynamic = 'force-dynamic';

/** PATCH { status: 'tracked' | 'dismissed' | 'suggested' } */
export async function PATCH(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const a = await requireContentAccess(req, 'content.edit'); if (!a.ok) return a.response;
  const { id } = await ctx.params;
  const b = await req.json().catch(() => ({})) as { status?: unknown };
  if (b.status !== 'tracked' && b.status !== 'dismissed' && b.status !== 'suggested') return NextResponse.json({ error: 'Status must be tracked, dismissed or suggested.' }, { status: 400 });
  const r = await prisma.keyword.updateMany({ where: { id, orgId: a.orgId }, data: { status: b.status } });
  return r.count ? NextResponse.json({ ok: true }) : NextResponse.json({ error: 'Keyword not found.' }, { status: 404 });
}
