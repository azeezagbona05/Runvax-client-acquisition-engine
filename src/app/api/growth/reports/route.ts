import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { adminRoute, audit, daysParam, fail, json, noStore, readBody, str } from '@/lib/growth/api';
import { conversionData } from '@/lib/growth/conversion';
import { measure, MEASURE_DAYS, suggest, verdict } from '@/lib/growth/actionShared';
import { buildReport } from '@/lib/growth/report';
import { reportMarkdown } from '@/lib/growth/reportShared';
import type { RangeDays } from '@/lib/growth/metrics';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function GET(req: NextRequest) {
  return adminRoute(async () => {
    const report = await buildReport(daysParam(req) as RangeDays);
    if (req.nextUrl.searchParams.get('format') === 'md') {
      return new NextResponse(reportMarkdown(report), { headers: { ...noStore, 'Content-Type': 'text/markdown; charset=utf-8', 'Content-Disposition': `attachment; filename="runvax-growth-${report.to}.md"` } });
    }
    const conv = await conversionData(MEASURE_DAYS);
    let actions: unknown[] = []; let tableMissing = false; let taken: string[] = [];
    try {
      const rows = await prisma.growthAction.findMany({ orderBy: { createdAt: 'desc' }, take: 100 });
      taken = rows.filter((r) => r.status !== 'done').map((r) => r.metric);
      actions = rows.map((r) => { const current = measure(r.metric, conv.funnel, conv.pages); return { ...r, current, verdict: r.status === 'dismissed' ? 'Dismissed' : verdict(r.baseline, current, r.doneAt) }; });
    } catch (e) { if ((e as { code?: string }).code !== 'P2021') throw e; tableMissing = true; }
    return json({ report, actions, tableMissing, suggestions: suggest(conv.funnel, conv.pages).filter((s) => !taken.includes(s.metric)) });
  });
}

export async function POST(req: NextRequest) {
  return adminRoute(async (admin) => {
    const b = await readBody(req);
    if (b.action === 'take' || b.action === 'dismiss') {
      // The title and before-value come from our own rules, never from the request.
      const conv = await conversionData(MEASURE_DAYS);
      const s = suggest(conv.funnel, conv.pages).find((x) => x.metric === str(b.metric, 220));
      if (!s) return fail('That suggestion no longer applies.', 409);
      if (await prisma.growthAction.findFirst({ where: { metric: s.metric, status: { not: 'done' } } })) return fail('That is already on the list.', 409);
      await prisma.growthAction.create({ data: { title: s.title, metric: s.metric, baseline: s.baseline, status: b.action === 'take' ? 'open' : 'dismissed', createdBy: admin.email } });
      return json({ ok: true });
    }
    const id = str(b.id, 40);
    if (b.action === 'done') {
      const row = await prisma.growthAction.findUnique({ where: { id } });
      if (!row || row.status !== 'open') return fail('Only an open action can be marked done.', 409);
      // The before-value is taken again now, so what changed while it waited is not credited to it.
      const conv = await conversionData(MEASURE_DAYS);
      await prisma.growthAction.update({ where: { id }, data: { status: 'done', doneAt: new Date(), baseline: measure(row.metric, conv.funnel, conv.pages) ?? row.baseline } });
      await audit(admin.email, 'growth_actions', 'Recommendation done', row.title);
      return json({ ok: true });
    }
    if (b.action === 'remove') { await prisma.growthAction.delete({ where: { id } }); return json({ ok: true }); }
    return fail('Unknown action.');
  });
}
