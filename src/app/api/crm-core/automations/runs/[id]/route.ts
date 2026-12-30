import { auditOrgUser } from '@/lib/audit/route';
import { NextRequest, NextResponse } from 'next/server';
import { crmRoute, body } from '@/lib/crm/core/route';
import { CrmError } from '@/lib/crm/core/service';
import { runAction } from '@/lib/crm/automation/service';

export const dynamic = 'force-dynamic';
/** { action: pause | resume | cancel | replied } */
export const PATCH = (req: NextRequest, { params }: { params: { id: string } }) => crmRoute(req, 'agent', async (a) => {
  const { action } = await body(req);
  if (action !== 'pause' && action !== 'resume' && action !== 'cancel' && action !== 'replied') throw new CrmError(400, 'Unknown action.');
  const run = await runAction(a, params.id, action);
  await auditOrgUser(req, a.orgId, a.userId, { action: 'crm.automation.run_changed', targetType: 'automation_run', targetId: params.id, after: { action, status: run.status } });
  return NextResponse.json({ run });
});
