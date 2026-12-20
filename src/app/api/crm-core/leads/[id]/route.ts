import { NextRequest, NextResponse } from 'next/server';
import { crmRoute, body } from '@/lib/crm/core/route';
import { updateLead } from '@/lib/crm/core/service';

export const PATCH = (req: NextRequest, { params }: { params: { id: string } }) => crmRoute(req, 'agent', async (a) => {
  const b = await body(req);
  const l = await updateLead(a, params.id, b);
  return NextResponse.json({ id: l.id, status: l.status });
});
