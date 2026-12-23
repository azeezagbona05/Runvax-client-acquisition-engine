import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { requireContentAccess } from '@/lib/content/access';

export const dynamic = 'force-dynamic';

/** PATCH { dismissed: boolean } : hide an issue you accept, or bring it back. A dismissed issue stays dismissed in later audits. */
export async function PATCH(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const a = await requireContentAccess(req, 'content.edit'); if (!a.ok) return a.response;
  const { id } = await ctx.params;
  const b = await req.json().catch(() => ({})) as { dismissed?: unknown };
  if (typeof b.dismissed !== 'boolean') return NextResponse.json({ error: 'Send { "dismissed": true | false }.' }, { status: 400 });
  const r = await prisma.seoIssue.updateMany({ where: { id, orgId: a.orgId, status: b.dismissed ? 'open' : 'dismissed' }, data: { status: b.dismissed ? 'dismissed' : 'open' } });
  return r.count ? NextResponse.json({ ok: true }) : NextResponse.json({ error: 'Issue not found.' }, { status: 404 });
}
