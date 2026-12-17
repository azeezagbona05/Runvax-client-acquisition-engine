import { NextRequest, NextResponse } from 'next/server';
import { requireOrg } from '@/lib/org/context';
import { listOrgIntegrations } from '@/lib/org/integrations';
import { can } from '@/lib/org/roles';

export const dynamic = 'force-dynamic';

/** Which integrations the active organization has connected. Status and non-secret facts only; viewers get 403. */
export async function GET(req: NextRequest) {
  const g = await requireOrg(req, { minRole: 'agent' });
  if (!g.ok) return g.response;
  const integrations = await listOrgIntegrations(g.ctx.orgId, g.ctx.role);
  return NextResponse.json({ integrations: integrations ?? [], canManage: can(g.ctx.role, 'integration.manage') });
}
