import { NextRequest, NextResponse } from 'next/server';
import { crmRoute, num } from '@/lib/crm/core/route';
import { listRuns } from '@/lib/crm/automation/service';

export const dynamic = 'force-dynamic';
/** ?kind=&automationId=&status=&contactId= : the monitor. Agents see only the contacts they may see. */
export const GET = (req: NextRequest) => crmRoute(req, 'viewer', async (a) => {
  const sp = new URL(req.url).searchParams;
  return NextResponse.json({ runs: await listRuns(a, { kind: sp.get('kind') || undefined, automationId: sp.get('automationId') || undefined, status: sp.get('status') || undefined, contactId: sp.get('contactId') || undefined, limit: num(sp.get('limit'), 100) }) });
});
