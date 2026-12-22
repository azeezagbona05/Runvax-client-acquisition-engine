import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { requireContentAccess } from '@/lib/content/access';
import { addKeyword, COMPETITION_NOTE } from '@/lib/seo/keywords';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const a = await requireContentAccess(req, 'content.read'); if (!a.ok) return a.response;
  const keywords = await prisma.keyword.findMany({ where: { orgId: a.orgId, status: { not: 'dismissed' } }, orderBy: [{ status: 'asc' }, { createdAt: 'desc' }], take: 300 });
  return NextResponse.json({ keywords, note: COMPETITION_NOTE });
}

/** POST { phrase } : a person adds a keyword they want to track. */
export async function POST(req: NextRequest) {
  const a = await requireContentAccess(req, 'content.edit'); if (!a.ok) return a.response;
  const b = await req.json().catch(() => ({})) as { phrase?: unknown };
  const r = await addKeyword(a.orgId, b.phrase);
  return 'error' in r ? NextResponse.json({ error: r.error }, { status: 400 }) : NextResponse.json({ id: r.id }, { status: 201 });
}
