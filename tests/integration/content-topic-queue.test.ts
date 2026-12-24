/** Bulk writing of topics, on a real disposable MySQL: only this organization's writable topics are queued, once, and capped. */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { prisma } from '@/lib/prisma';
import { queueTopics, queuedTopicIds, MAX_BATCH } from '@/lib/content/topicQueue';

const orgs = ['org_tq_a', 'org_tq_b'];
const topic = (orgId: string, id: string, status = 'new') => prisma.contentOpportunity.create({ data: { id, orgId, topic: `Topic ${id}`, keyword: id, intent: 'informational', rationale: 'x', source: 'manual', status, dedupeKey: id } });
const clean = async () => { await prisma.contentJob.deleteMany({ where: { orgId: { in: orgs } } }); await prisma.contentOpportunity.deleteMany({ where: { orgId: { in: orgs } } }); await prisma.organization.deleteMany({ where: { id: { in: orgs } } }); };

beforeAll(async () => {
  await clean();
  for (const id of orgs) await prisma.organization.create({ data: { id, name: id, slug: id } });
  await topic('org_tq_a', 'tq_a1'); await topic('org_tq_a', 'tq_a2', 'briefed'); await topic('org_tq_a', 'tq_done', 'written'); await topic('org_tq_b', 'tq_b1');
  for (let i = 0; i < MAX_BATCH + 3; i++) await topic('org_tq_a', `tq_many_${i}`);
});
afterAll(clean);

describe('queueing several topics', () => {
  it('queues only writable topics of the calling organization', async () => {
    expect(await queueTopics('org_tq_a', ['tq_a1', 'tq_a2', 'tq_done', 'tq_b1', 'nope'])).toBe(2);
    expect(Array.from(await queuedTopicIds('org_tq_a')).sort()).toEqual(['tq_a1', 'tq_a2']);
    expect((await queuedTopicIds('org_tq_b')).size).toBe(0);
  });
  it('does not queue the same topic twice', async () => { expect(await queueTopics('org_tq_a', ['tq_a1'])).toBe(0); });
  it('never queues more than the batch limit', async () => {
    expect(await queueTopics('org_tq_a', Array.from({ length: MAX_BATCH + 3 }, (_, i) => `tq_many_${i}`))).toBe(MAX_BATCH);
  });
});
