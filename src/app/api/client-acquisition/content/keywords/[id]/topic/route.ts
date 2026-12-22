import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { requireContentAccess } from '@/lib/content/access';
import { addOpportunity } from '@/lib/content/opportunities';
import { orgAgent } from '@/lib/content/mode';
import { topicFromKeyword } from '@/lib/seo/keywords';

export const dynamic = 'force-dynamic';

/** POST: turn a keyword into an article topic the agent can write. */
export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const a = await requireContentAccess(req, 'content.edit'); if (!a.ok) return a.response;
  const { id } = await ctx.params;
  const k = await prisma.keyword.findFirst({ where: { id, orgId: a.orgId } });
  if (!k) return NextResponse.json({ error: 'Keyword not found.' }, { status: 404 });
  const r = await addOpportunity(a.orgId, (await orgAgent(a.orgId))?.id ?? null, { topic: topicFromKeyword(k), keyword: k.phrase, intent: k.intent, rationale: k.coverage === 'gap' ? 'Nothing on your site targets this keyword yet.' : 'Added from your keyword list.' });
  if ('error' in r) return NextResponse.json({ error: r.error }, { status: 400 });
  await prisma.keyword.update({ where: { id: k.id }, data: { status: 'tracked' } });
  return NextResponse.json({ opportunityId: r.id }, { status: 201 });
}
