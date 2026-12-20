import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { studioRoute, readBody } from '@/lib/studio/route';
import { parseSpend } from '@/lib/studio/results/calc';

export const dynamic = 'force-dynamic';
/** PUT { amount, currency }: what the business says it has spent advertising this campaign. An empty amount removes it. */
export const PUT = (req: NextRequest, { params }: { params: Promise<{ id: string }> }) => studioRoute(req, 'manager', async (a) => {
  const v = parseSpend(await readBody(req));
  if ('error' in v) return NextResponse.json({ error: v.error }, { status: 400 });
  const r = await prisma.campaignStudio.updateMany({ where: { id: (await params).id, orgId: a.orgId }, data: { adSpend: v.amount, adSpendCurrency: v.currency, adSpendUpdatedAt: v.amount === null ? null : new Date() } });
  return r.count ? NextResponse.json({ ok: true }) : NextResponse.json({ error: 'Campaign not found.' }, { status: 404 });
});
