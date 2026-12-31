import { NextRequest, NextResponse } from 'next/server';
import { auditOrgUser } from '@/lib/audit/route';
import { crmRoute, body } from '@/lib/crm/core/route';
import { getAutoErase, setAutoErase } from '@/lib/crm/core/erase';
import { CrmError } from '@/lib/crm/core/service';

export const dynamic = 'force-dynamic';
export const GET = (req: NextRequest) => crmRoute(req, 'manager', async (a) => NextResponse.json(await getAutoErase(a)));
/** { on: boolean } */
export const POST = (req: NextRequest) => crmRoute(req, 'owner', async (a) => {
  const { on } = await body(req);
  if (typeof on !== 'boolean') throw new CrmError(400, 'Say whether it should be on.');
  const r = await setAutoErase(a, on);
  await auditOrgUser(req, a.orgId, a.userId, { action: 'crm.auto_erase.changed', targetType: 'crm_settings', after: { on } });
  return NextResponse.json(r);
});
