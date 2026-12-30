import { NextRequest } from 'next/server';
import { crmRoute } from '@/lib/crm/core/route';
import { auditOrgUser } from '@/lib/audit/route';
import { exportCsv } from '@/lib/crm/core/queries';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;
const FILTERS = ['q', 'view', 'status', 'assignee', 'tag', 'companyId', 'sort', 'source', 'priority', 'qualification'] as const;
/** ?entity=leads|contacts plus the same filters as the list, so the file holds what the screen shows. */
export const GET = (req: NextRequest) => crmRoute(req, 'manager', async (a) => {
  const sp = new URL(req.url).searchParams, entity = sp.get('entity') === 'contacts' ? 'contacts' : 'leads';
  const f = Object.fromEntries(FILTERS.flatMap((k) => (sp.get(k) ? [[k, sp.get(k)!]] : [])));
  const csv = await exportCsv(a, entity, f);
  await auditOrgUser(req, a.orgId, a.userId, { action: 'crm.exported', targetType: 'crm_export', description: `Exported CRM ${entity}`, meta: { entity, filtered: Object.keys(f).filter((k) => k !== 'sort').join(', ') || undefined } });
  return new Response(csv, { headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="crm-${entity}.csv"`, 'cache-control': 'no-store' } });
});
