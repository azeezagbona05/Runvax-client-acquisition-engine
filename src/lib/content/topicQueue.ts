import { prisma } from '@/lib/prisma';
import { enqueue } from './jobs';

/** How many topics one click may queue: enough to fill a month, small enough that nobody floods their site or their AI allowance by accident. */
export const MAX_BATCH = 10;

/** Queues the writing of this organization's chosen topics. Ids from anywhere else, or already written, are ignored. Returns how many were newly queued. */
export async function queueTopics(orgId: string, ids: string[]): Promise<number> {
  const opps = await prisma.contentOpportunity.findMany({ where: { orgId, id: { in: ids.slice(0, MAX_BATCH) }, status: { in: ['new', 'briefed'] } }, orderBy: { createdAt: 'asc' } });
  let n = 0; for (const o of opps) if ((await enqueue(orgId, 'generate', o.id, { opportunityId: o.id })).created) n++;
  return n;
}

/** Topics of this organization that are waiting for, or in, a writing run. */
export async function queuedTopicIds(orgId: string): Promise<Set<string>> {
  const jobs = await prisma.contentJob.findMany({ where: { orgId, type: 'generate', status: { in: ['queued', 'running'] } }, select: { payload: true }, take: 200 });
  return new Set(jobs.map((j) => (j.payload as { opportunityId?: string } | null)?.opportunityId).filter((x): x is string => !!x));
}
