import { auditOrgUser } from '@/lib/audit/route';
import { NextRequest, NextResponse } from 'next/server';
import { crmRoute, body } from '@/lib/crm/core/route';
import { importCampaignRecords } from '@/lib/crm/core/feeds';
import { bringOverRecords } from '@/lib/crm/core/campaignRecords';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;
/** Bring earlier campaign replies, campaign outcomes, saved prospects, and the notes and tasks kept on campaign contacts into the CRM. { includeHeld? } */
export const POST = (req: NextRequest) => crmRoute(req, 'manager', async (a) => {
  const started = Date.now(), b = await body(req);
  const r = { ...(await importCampaignRecords(a)), written: await bringOverRecords(a, { includeHeld: b.includeHeld === true, until: started + 40_000 }) };
  await auditOrgUser(req, a.orgId, a.userId, { action: 'crm.imported', targetType: 'crm_contact', description: 'Brought campaign records into the CRM', meta: { replies: r.replies, companies: r.companies, ...r.written } });
  return NextResponse.json(r);
});
