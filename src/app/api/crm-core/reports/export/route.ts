import { NextRequest } from 'next/server';
import { crmRoute } from '@/lib/crm/core/route';
import { exportReport } from '@/lib/crm/metrics/reports';

export const dynamic = 'force-dynamic';
/** ?report=leads|appointments|conversations|emails&preset=...|from=&to= */
export const GET = (req: NextRequest) => crmRoute(req, 'manager', async (a) => {
  const sp = new URL(req.url).searchParams;
  const { csv, filename } = await exportReport(a, sp.get('report') ?? '', { preset: sp.get('preset') ?? undefined, from: sp.get('from') ?? undefined, to: sp.get('to') ?? undefined });
  return new Response(csv, { headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="${filename}"`, 'cache-control': 'no-store' } });
});
