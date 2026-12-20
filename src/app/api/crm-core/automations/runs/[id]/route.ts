import { NextRequest, NextResponse } from 'next/server';
import { crmRoute, body } from '@/lib/crm/core/route';
import { CrmError } from '@/lib/crm/core/service';
import { runAction } from '@/lib/crm/automation/service';

export const dynamic = 'force-dynamic';
/** { action: pause | resume | cancel | replied } */
export const PATCH = (req: NextRequest, { params }: { params: { id: string } }) => crmRoute(req, 'agent', async (a) => {
  const { action } = await body(req);
  if (action !== 'pause' && action !== 'resume' && action !== 'cancel' && action !== 'replied') throw new CrmError(400, 'Unknown action.');
  return NextResponse.json({ run: await runAction(a, params.id, action) });
});
