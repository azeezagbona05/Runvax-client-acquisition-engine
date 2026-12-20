import { NextRequest, NextResponse } from 'next/server';
import { crmRoute, body } from '@/lib/crm/core/route';
import { CrmError } from '@/lib/crm/core/service';
import { getAutomation, setAutomationStatus, deleteAutomation } from '@/lib/crm/automation/service';

export const dynamic = 'force-dynamic';
type P = { params: { id: string } };
export const GET = (req: NextRequest, { params }: P) => crmRoute(req, 'viewer', async (a) => NextResponse.json({ automation: await getAutomation(a.orgId, params.id) }));
/** { action: activate | pause | archive } */
export const PATCH = (req: NextRequest, { params }: P) => crmRoute(req, 'manager', async (a) => {
  const { action } = await body(req);
  if (action !== 'activate' && action !== 'pause' && action !== 'archive') throw new CrmError(400, 'Unknown action.');
  return NextResponse.json({ automation: await setAutomationStatus(a, params.id, action) });
});
export const DELETE = (req: NextRequest, { params }: P) => crmRoute(req, 'manager', async (a) => { await deleteAutomation(a, params.id); return NextResponse.json({ ok: true }); });
