import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { requireContentAccess } from '@/lib/content/access';
import { addOpportunity } from '@/lib/content/opportunities';
import { orgAgent } from '@/lib/content/mode';
import { presentOpportunity } from '@/lib/content/present-admin';
import { queuedTopicIds } from '@/lib/content/topicQueue';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const a = await requireContentAccess(req, 'content.read'); if (!a.ok) return a.response;
  const rows = await prisma.contentOpportunity.findMany({ where: { orgId: a.orgId, status: { not: 'dismissed' } }, orderBy: { createdAt: 'desc' }, take: 100 });
  const queued = await queuedTopicIds(a.orgId);
  return NextResponse.json({ opportunities: rows.map((o) => ({ ...presentOpportunity(o), queued: queued.has(o.id) })) });
}

/** POST { topic, keyword? } : a person adds a topic of their own. */
export async function POST(req: NextRequest) {
  const a = await requireContentAccess(req, 'content.edit'); if (!a.ok) return a.response;
  const b = await req.json().catch(() => ({})) as { topic?: unknown; keyword?: unknown };
  const r = await addOpportunity(a.orgId, (await orgAgent(a.orgId))?.id ?? null, b);
  return 'error' in r ? NextResponse.json({ error: r.error }, { status: 400 }) : NextResponse.json({ id: r.id }, { status: 201 });
}
