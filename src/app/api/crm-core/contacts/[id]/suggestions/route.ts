import { auditOrgUser } from '@/lib/audit/route';
import { NextRequest, NextResponse } from 'next/server';
import { crmRoute, body } from '@/lib/crm/core/route';
import { decideSuggestion } from '@/lib/crm/core/suggestions';

/** { key, decision: 'accept' | 'dismiss', assigneeId?, dueAt? }. Accepting adds a task. */
export const POST = (req: NextRequest, { params }: { params: { id: string } }) => crmRoute(req, 'agent', async (a) => {
  const b = await body(req);
  const r = await decideSuggestion(a, params.id, b);
  await auditOrgUser(req, a.orgId, a.userId, { action: r.taskId ? 'crm.suggestion.accepted' : 'crm.suggestion.dismissed', targetType: 'crm_contact', targetId: params.id, meta: { suggestion: String(b.key).split(':')[0], taskId: r.taskId } });
  return NextResponse.json(r);
});
