import { auditOrgUser } from '@/lib/audit/route';
import { NextRequest, NextResponse } from 'next/server';
import { crmRoute } from '@/lib/crm/core/route';
import { importCampaignRecords } from '@/lib/crm/core/feeds';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;
/** Bring earlier campaign replies, campaign outcomes and saved prospects into the CRM. */
export const POST = (req: NextRequest) => crmRoute(req, 'manager', async (a) => {
  const r = await importCampaignRecords(a);
  await auditOrgUser(req, a.orgId, a.userId, { action: 'crm.imported', targetType: 'crm_contact', description: 'Brought campaign records into the CRM', meta: { ...r } });
  return NextResponse.json(r);
});
