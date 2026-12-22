import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { requireContentAccess } from '@/lib/content/access';

export const dynamic = 'force-dynamic';

/** PATCH { dismiss: true } : drop a topic you do not want. It is remembered, so the agent does not suggest it again. */
export async function PATCH(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const a = await requireContentAccess(req, 'content.edit'); if (!a.ok) return a.response;
  const { id } = await ctx.params;
  const r = await prisma.contentOpportunity.updateMany({ where: { id, orgId: a.orgId, status: { in: ['new', 'briefed'] } }, data: { status: 'dismissed' } });
  return r.count ? NextResponse.json({ ok: true }) : NextResponse.json({ error: 'Topic not found, or it is already being written.' }, { status: 404 });
}
