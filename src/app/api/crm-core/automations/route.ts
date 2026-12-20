import { NextRequest, NextResponse } from 'next/server';
import { crmRoute, body } from '@/lib/crm/core/route';
import { listAutomations, saveAutomation, automationSummary } from '@/lib/crm/automation/service';
import { TRIGGERS } from '@/lib/crm/automation/constants';
import { prisma } from '@/lib/prisma';

export const dynamic = 'force-dynamic';
export const GET = (req: NextRequest) => crmRoute(req, 'viewer', async (a) => {
  const kind = new URL(req.url).searchParams.get('kind') ?? undefined;
  const [automations, summary, services] = await Promise.all([listAutomations(a.orgId, kind), automationSummary(a.orgId), prisma.crmService.findMany({ where: { orgId: a.orgId, active: true }, select: { id: true, name: true }, orderBy: { name: 'asc' } })]);
  return NextResponse.json({ automations, summary, services, triggers: Object.entries(TRIGGERS).map(([id, t]) => ({ id, label: t.label, kinds: t.kinds })) });
});
/** Create (no id) or update ({ id }) an automation. Managers and above. */
export const POST = (req: NextRequest) => crmRoute(req, 'manager', async (a) => {
  const b = await body(req); const id = typeof b.id === 'string' && b.id ? b.id : null;
  return NextResponse.json({ automation: await saveAutomation(a, id, b) }, { status: id ? 200 : 201 });
});
