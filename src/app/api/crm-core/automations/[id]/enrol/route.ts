import { auditOrgUser } from '@/lib/audit/route';
import { NextRequest, NextResponse } from 'next/server';
import { crmRoute, body } from '@/lib/crm/core/route';
import { CrmError } from '@/lib/crm/core/service';
import { enrolManually } from '@/lib/crm/automation/service';

export const dynamic = 'force-dynamic';
/** { contactId }: start this automation on one contact by hand. */
export const POST = (req: NextRequest, { params }: { params: { id: string } }) => crmRoute(req, 'agent', async (a) => {
  const { contactId } = await body(req);
  if (typeof contactId !== 'string' || !contactId) throw new CrmError(400, 'Choose a contact.');
  const run = await enrolManually(a, params.id, contactId);
  await auditOrgUser(req, a.orgId, a.userId, { action: 'crm.automation.enrolled', targetType: 'crm_automation', targetId: params.id, meta: { contactId } });
  return NextResponse.json({ run }, { status: 201 });
});
