import { auditOrgUser } from '@/lib/audit/route';
import { NextRequest, NextResponse } from 'next/server';
import { crmRoute, body } from '@/lib/crm/core/route';
import { listAutomations, saveAutomation, automationSummary, messageOptions } from '@/lib/crm/automation/service';
import { TRIGGERS } from '@/lib/crm/automation/constants';
import { prisma } from '@/lib/prisma';
import { listPipelines } from '@/lib/crm/core/pipeline';

export const dynamic = 'force-dynamic';
export const GET = (req: NextRequest) => crmRoute(req, 'viewer', async (a) => {
  const kind = new URL(req.url).searchParams.get('kind') ?? undefined;
  const [automations, summary, services, pipelines, messages] = await Promise.all([listAutomations(a.orgId, kind), automationSummary(a.orgId), prisma.crmService.findMany({ where: { orgId: a.orgId, active: true }, select: { id: true, name: true }, orderBy: { name: 'asc' } }), listPipelines(a), messageOptions(a.orgId)]);
  return NextResponse.json({ automations, summary, services, messages, stages: pipelines.flatMap((p) => p.stages.map((s) => ({ id: s.id, name: pipelines.length > 1 ? `${p.name}: ${s.name}` : s.name }))), triggers: Object.entries(TRIGGERS).map(([id, t]) => ({ id, label: t.label, kinds: t.kinds })) });
});
/** Create (no id) or update ({ id }) an automation. Managers and above. */
export const POST = (req: NextRequest) => crmRoute(req, 'manager', async (a) => {
  const b = await body(req); const id = typeof b.id === 'string' && b.id ? b.id : null;
  const automation = await saveAutomation(a, id, b);
  await auditOrgUser(req, a.orgId, a.userId, { action: 'crm.automation.saved', targetType: 'crm_automation', targetId: automation.id, targetName: automation.name, after: { trigger: automation.trigger, requireApproval: automation.requireApproval, steps: automation.steps.length } });
  return NextResponse.json({ automation }, { status: id ? 200 : 201 });
});
