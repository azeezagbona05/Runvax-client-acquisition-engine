import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { requireContentAccess } from '@/lib/content/access';
import { orgAgent } from '@/lib/content/mode';
import { startAudit } from '@/lib/seo/audit';
import { drain } from '@/lib/content/engine';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/** POST: start an audit of the website set in the Visibility Agent (or the organization's website). Returns at once; the crawl runs in slices. */
export async function POST(req: NextRequest) {
  const a = await requireContentAccess(req, 'content.edit'); if (!a.ok) return a.response;
  const agent = await orgAgent(a.orgId);
  const cfgUrl = (agent?.config as { business?: { url?: string } } | null)?.business?.url;
  const settings = cfgUrl ? null : await prisma.organizationSettings.findUnique({ where: { orgId: a.orgId }, select: { website: true } }).catch(() => null);
  const r = await startAudit(a.orgId, cfgUrl || settings?.website || '', 'manual', a.userId);
  if ('error' in r) return NextResponse.json({ error: r.error }, { status: 400 });
  if (r.started) await drain({ orgId: a.orgId, budgetMs: 35_000, perJobMs: 30_000 }).catch(() => undefined);
  const audit = await prisma.seoAudit.findUnique({ where: { id: r.audit.id } });
  return NextResponse.json({ audit, started: r.started }, { status: r.started ? 202 : 200 });
}
