import type { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import type { OwnerScope } from '@/lib/org/scope';
import { assessReadiness } from './process';
import { refOf } from './manage';

/**
 * Before a receptionist goes live: is what it learned complete enough, and what does it NOT know? Read-only.
 *  - `blockers`: no usable website knowledge (still reading, failed), or a read with serious gaps. Going live then needs the owner to say so.
 *  - `limitations`: it can go live, but the owner should know (no prices or hours found, details needing review).
 */
export interface GoLive { blockers: string[]; limitations: string[]; sources: Array<{ id: string; name: string; status: string }> }

export async function goLiveCheck(scope: OwnerScope, knowledgeIds: string[], opts: { hasNotes: boolean }): Promise<GoLive> {
  const out: GoLive = { blockers: [], limitations: [], sources: [] };
  if (!knowledgeIds.length) return out;
  const rows = await prisma.knowledgeSource.findMany({ where: { AND: [{ id: { in: knowledgeIds.slice(0, 20) }, kind: 'website' }, scope.where as Prisma.KnowledgeSourceWhereInput] } });
  const gaps: string[] = [];
  for (const s of rows.filter((x) => (x.meta as { discovery?: boolean } | null)?.discovery)) {
    out.sources.push({ id: s.id, name: s.name, status: s.status });
    if (s.status === 'pending' || s.status === 'scanning') { out.blockers.push(`${s.name} is still being read. The receptionist does not know it yet.`); continue; }
    if (s.status === 'failed') { out.blockers.push(`${s.name} could not be read${s.error ? `: ${s.error}` : ''}. Add documents or write what the receptionist should know.`); continue; }
    const r = await assessReadiness(refOf(s));
    gaps.push(...r.reasons.map((x) => `${s.name}: ${x}`));
    out.limitations.push(...r.limitations.map((x) => `${s.name}: ${x}`));
    if (s.error) out.limitations.push(`${s.name}: ${s.error}`);
  }
  // Notes, documents or another website that did read cover for one that is not ready. A second unreadable source does not.
  const usable = await prisma.knowledgeSource.count({ where: { AND: [{ id: { in: knowledgeIds.slice(0, 20) }, status: { in: ['ready', 'needs_review'] } }, scope.where as Prisma.KnowledgeSourceWhereInput] } });
  // The owner's own notes cover for either; another source covers only for one that could not be read at all.
  out.blockers = opts.hasNotes ? [] : [...(usable > 0 ? [] : out.blockers), ...gaps];
  if (opts.hasNotes) out.limitations.push(...gaps);
  return out;
}
