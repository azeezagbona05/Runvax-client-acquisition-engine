import { NextRequest, NextResponse } from 'next/server';
import { crmRoute, body } from '@/lib/crm/core/route';
import { CrmError } from '@/lib/crm/core/service';
import { decideSend } from '@/lib/crm/automation/service';

export const dynamic = 'force-dynamic';
/** { action: approve | reject, subject?, body? } : approving sends the message (edited if you changed it) as soon as the send window allows. */
export const PATCH = (req: NextRequest, { params }: { params: { id: string } }) => crmRoute(req, 'agent', async (a) => {
  const b = await body(req);
  if (b.action !== 'approve' && b.action !== 'reject') throw new CrmError(400, 'Unknown action.');
  return NextResponse.json(await decideSend(a, params.id, { action: b.action, subject: b.subject, body: b.body }));
});
