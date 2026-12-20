import { NextRequest } from 'next/server';
import { crmRoute } from '@/lib/crm/core/route';
import { exportCsv } from '@/lib/crm/core/queries';

export const dynamic = 'force-dynamic';
export const GET = (req: NextRequest) => crmRoute(req, 'manager', async (a) => {
  const entity = new URL(req.url).searchParams.get('entity') === 'contacts' ? 'contacts' : 'leads';
  return new Response(await exportCsv(a, entity), { headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="crm-${entity}.csv"`, 'cache-control': 'no-store' } });
});
