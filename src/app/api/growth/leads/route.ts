import { NextRequest, NextResponse } from 'next/server';
import { adminRoute, audit, json, noStore } from '@/lib/growth/api';
import { searchConsoleMissing } from '@/lib/growth/google';
import { leadList, revenueBySource, searchesBehindSignups } from '@/lib/growth/leads';
import { section } from '@/lib/growth/metrics';
import { STAGE_LABEL, toCsv, UNKNOWN_CURRENCY } from '@/lib/growth/revenueShared';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function GET(req: NextRequest) {
  return adminRoute(async (admin) => {
    const q = req.nextUrl.searchParams;
    const days = [7, 28, 90, 365].includes(Number(q.get('days'))) ? Number(q.get('days')) : 28;
    const touch = q.get('touch') === 'last' ? 'last' : 'first';
    if (q.get('format') === 'csv') {
      const { leads } = await leadList(days);
      // Exporting personal data is recorded.
      await audit(admin.email, 'growth_export', 'Leads exported', `${leads.length} accounts, last ${days} days`);
      const csv = toCsv(
        ['joined', 'name', 'email', 'stage', 'plan', 'first_channel', 'landing_page', 'campaign', 'referrer', 'last_channel', 'revenue_minor_units'],
        leads.map((l) => [l.joined, l.name, l.email, STAGE_LABEL[l.stage], l.plan, l.firstChannel, l.landing, l.campaign, l.referrer, l.lastChannel, Object.entries(l.revenue).map(([c, v]) => `${c === UNKNOWN_CURRENCY ? '?' : c} ${v}`).join('; ')]),
      );
      return new NextResponse(csv, { headers: { ...noStore, 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="runvax-leads-${days}d.csv"` } });
    }
    const list = await section(() => leadList(days));
    const revenue = await section(() => revenueBySource(days, touch));
    const searches = await section(() => searchesBehindSignups(list.status === 'ok' ? list.data.leads : [], Math.min(days, 90)), searchConsoleMissing());
    return json({ days, touch, list, revenue, searches });
  });
}
