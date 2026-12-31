import type { ContentOpportunity, Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { NoAi } from './ai';
import type { OrgContext } from './context';
import { buildBrief, rulesBrief, type Brief } from './generate';

/** Plans one topic and keeps the plan on it, so the writer starts from the same brief. A topic that has one keeps it. Without AI the plain outline answers, and says so. */
export async function briefTopic(opp: ContentOpportunity, ctx: OrgContext): Promise<{ brief: Brief; note: string | null }> {
  if (opp.brief) return { brief: opp.brief as unknown as Brief, note: 'This topic already had a brief, so that one is shown.' };
  let brief: Brief, note: string | null = null;
  try { brief = await buildBrief(opp, ctx); } catch (e) {
    if (!(e instanceof NoAi)) console.error('[content] brief failed:', e instanceof Error ? e.message.slice(0, 160) : 'error');
    brief = rulesBrief(opp, ctx);
    note = `${e instanceof NoAi && e.reason === 'allowance' ? 'The daily AI allowance is used up' : 'No AI was available'}, so this is a plain outline, not a researched plan.`;
  }
  // A plain outline is not kept: the writer should plan properly once AI is available.
  if (brief.builtBy === 'ai') await prisma.contentOpportunity.updateMany({ where: { id: opp.id, orgId: ctx.orgId, status: 'new' }, data: { brief: brief as unknown as Prisma.InputJsonValue, status: 'briefed' } });
  return { brief, note };
}
