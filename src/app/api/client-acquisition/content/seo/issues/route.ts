import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { requireContentAccess } from '@/lib/content/access';

export const dynamic = 'force-dynamic';

/** GET ?status=open|dismissed|fixed&severity=high|medium|low */
export async function GET(req: NextRequest) {
  const a = await requireContentAccess(req, 'content.read'); if (!a.ok) return a.response;
  const q = req.nextUrl.searchParams, status = q.get('status') ?? 'open', severity = q.get('severity');
  if (!['open', 'dismissed', 'fixed'].includes(status)) return NextResponse.json({ error: 'Unknown status.' }, { status: 400 });
  const issues = await prisma.seoIssue.findMany({ where: { orgId: a.orgId, status, ...(severity && ['high', 'medium', 'low'].includes(severity) ? { severity } : {}) }, orderBy: [{ severity: 'asc' }, { lastSeenAt: 'desc' }], take: 300 });
  return NextResponse.json({ issues });
}
