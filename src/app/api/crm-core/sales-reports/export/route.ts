import { NextRequest } from 'next/server';
import { exportSales } from '@/lib/crm/sales/reports';
import { salesRoute } from '@/lib/crm/sales/route';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;
export const GET = (req: NextRequest) => salesRoute(req, 'reports.sales', async (a) => {
  const q = req.nextUrl.searchParams, f = await exportSales(a, q.get('report') ?? 'sales', { preset: q.get('preset') ?? undefined, from: q.get('from') ?? undefined, to: q.get('to') ?? undefined });
  return new Response(f.csv, { headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${f.filename}"`, 'Cache-Control': 'private, no-store' } });
});
