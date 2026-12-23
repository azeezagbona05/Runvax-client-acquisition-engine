import { auditOrgUser } from '@/lib/audit/route';
import { NextRequest, NextResponse } from 'next/server';
import { crmRoute, body } from '@/lib/crm/core/route';
import { updateTask } from '@/lib/crm/core/tasks';

export const dynamic = 'force-dynamic';
export const PATCH = (req: NextRequest, { params }: { params: { id: string } }) => crmRoute(req, 'agent', async (a) => { const b = await body(req); const t = await updateTask(a, params.id, b); await auditOrgUser(req, a.orgId, a.userId, { action: b.done === true ? 'crm.task.completed' : 'crm.task.updated', targetType: 'crm_task', targetId: t.id, meta: { fields: Object.keys(b).slice(0, 12) } }); return NextResponse.json({ id: t.id }); });
