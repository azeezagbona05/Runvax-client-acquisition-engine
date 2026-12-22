import type { ContentJob, ContentOpportunity } from '@prisma/client';

const NOTES: Record<string, string> = {
  plan: 'Article writing needs a Pro or Agency plan.', no_ai: 'No AI is available right now, so nothing was written. Nothing was made up in its place.',
  allowance: 'Your daily AI allowance is used up. It will try again on the next run.', no_agent: 'Set up your Visibility Agent first.', no_provider: 'No AI is available right now.', not_needed: 'Already done.',
};
export const presentOpportunity = (o: ContentOpportunity) => ({ id: o.id, topic: o.topic, keyword: o.keyword, intent: o.intent, rationale: o.rationale, source: o.source, status: o.status, postId: o.postId, hasBrief: !!o.brief, brief: o.brief ?? null, createdAt: o.createdAt.toISOString() });
export function presentJob(j: ContentJob) {
  const r = (j.result && typeof j.result === 'object' ? j.result : {}) as { skipped?: string; notice?: string | null };
  return { id: j.id, type: j.type, status: j.status, attempts: j.attempts, error: j.error, note: r.skipped ? (NOTES[r.skipped] ?? r.skipped) : r.notice ?? null, result: j.result ?? null, createdAt: j.createdAt.toISOString(), updatedAt: j.updatedAt.toISOString() };
}
