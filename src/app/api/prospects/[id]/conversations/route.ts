import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { ownerScope } from '@/lib/org/scope';
import { findVisibleProspect, mayDeleteProspect, prospectsReadOnly } from '@/lib/org/prospects';
import { logAgentActivity } from '@/lib/agentActivity';
import type { ConversationEntry } from '@/types';

export const dynamic = 'force-dynamic';

type Params = { params: { id: string } };

export async function POST(req: NextRequest, { params }: Params) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const entry = await req.json() as Omit<ConversationEntry, 'id' | 'timestamp'>;

  const scope = await ownerScope(req, session.user.id);
  if (prospectsReadOnly(scope)) return NextResponse.json({ error: 'Your role is read-only.' }, { status: 403 });
  const prospect = await findVisibleProspect(params.id, scope);
  if (!prospect) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }

  const full: ConversationEntry = {
    ...entry,
    id: `${Date.now()}_${Math.random().toString(36).slice(2)}`,
    timestamp: new Date().toISOString(),
  };

  await prisma.conversation.create({
    data: {
      prospectId: params.id,
      type: entry.type,
      channel: entry.channel,
      replyType: entry.replyType ?? null,
      framework: entry.framework ?? null,
      content: JSON.stringify(full),
    },
  });

  if (entry.type === 'sent') {
    await logAgentActivity({
      userId: session.user.id,
      orgId: prospect.orgId,
      agentKey: 'outreach',
      action: 'message_sent',
      title: `Sent ${entry.channel} message to ${prospect.businessName}`,
    });
  }

  return NextResponse.json(full, { status: 201 });
}
