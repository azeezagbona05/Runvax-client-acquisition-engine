import { auditOrgUser } from '@/lib/audit/route';
import { NextRequest, NextResponse } from 'next/server';
import { crmRoute, body } from '@/lib/crm/core/route';
import { getConversation, assignConversation, takeOver, releaseToAi, resolveConversation, reopenConversation, summariseConversation, addConversationNote } from '@/lib/crm/core/conversations';
import { CrmError } from '@/lib/crm/core/service';

export const dynamic = 'force-dynamic';
export const GET = (req: NextRequest, { params }: { params: { id: string } }) => crmRoute(req, 'viewer', async (a) => NextResponse.json(await getConversation(a, params.id, { all: new URL(req.url).searchParams.get('all') === '1' })));

/** { action: assign (assigneeId) | takeover | release | resolve | reopen | summarise | note (text) } */
export const PATCH = (req: NextRequest, { params }: { params: { id: string } }) => crmRoute(req, 'agent', async (a) => {
  const b = await body(req); const id = params.id;
  switch (b.action) {
    case 'assign': await assignConversation(a, id, b.assigneeId); await auditOrgUser(req, a.orgId, a.userId, { action: 'crm.conversation.assigned', targetType: 'conversation', targetId: id, after: { assigneeId: b.assigneeId } }); break;
    case 'takeover': await takeOver(a, id); break;
    case 'release': await releaseToAi(a, id); break;
    case 'resolve': await resolveConversation(a, id); break;
    case 'reopen': await reopenConversation(a, id); break;
    case 'summarise': return NextResponse.json(await summariseConversation(a, id));
    case 'note': await addConversationNote(a, id, b.text); break;
    default: throw new CrmError(400, 'Unknown action');
  }
  return NextResponse.json({ ok: true });
});
