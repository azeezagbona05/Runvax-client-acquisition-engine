import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { requireContentAccess } from '@/lib/content/access';
import { CANNOT_SEE } from '@/lib/seo/analyze';

export const dynamic = 'force-dynamic';

/** The latest audit of this organization's website, with its open issues. Read-only. */
export async function GET(req: NextRequest) {
  const a = await requireContentAccess(req, 'content.read'); if (!a.ok) return a.response;
  const audit = await prisma.seoAudit.findFirst({ where: { orgId: a.orgId }, orderBy: { startedAt: 'desc' } });
  const issues = await prisma.seoIssue.findMany({ where: { orgId: a.orgId, status: 'open' }, orderBy: [{ severity: 'asc' }, { lastSeenAt: 'desc' }], take: 200 });
  const counts = { high: 0, medium: 0, low: 0 } as Record<string, number>; for (const i of issues) counts[i.severity] = (counts[i.severity] ?? 0) + 1;
  return NextResponse.json({ audit, openIssues: counts, issues, cannotSee: CANNOT_SEE });
}
