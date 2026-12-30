import { auditOrgUser } from '@/lib/audit/route';
import { NextRequest, NextResponse } from 'next/server';
import { crmRoute, body } from '@/lib/crm/core/route';
import { deleteFilter, listSavedFilters, saveFilter } from '@/lib/crm/core/savedFilters';

export const dynamic = 'force-dynamic';
/** ?entity=leads|contacts|tasks|opportunities: the person's own filters and those shared with the team. */
export const GET = (req: NextRequest) => crmRoute(req, 'viewer', async (a) => NextResponse.json({ filters: await listSavedFilters(a, new URL(req.url).searchParams.get('entity')) }));
/** { entity, name, query, shared? } */
export const POST = (req: NextRequest) => crmRoute(req, 'agent', async (a) => {
  const f = await saveFilter(a, await body(req));
  if (f.shared) await auditOrgUser(req, a.orgId, a.userId, { action: 'crm.filter.shared', targetType: 'crm_filter', targetId: f.id, targetName: f.name });
  return NextResponse.json({ id: f.id }, { status: 201 });
});
/** { id } */
export const DELETE = (req: NextRequest) => crmRoute(req, 'agent', async (a) => { await deleteFilter(a, (await body(req)).id); return NextResponse.json({ ok: true }); });
