import type { PublishMode } from '@/lib/agents/kinds';
import type { Action } from '@/lib/org/roles';

/**
 * The article lifecycle as data, so the routes, the scheduler and the tests read one table.
 * researching -> generating -> draft -> in_review -> approved -> (scheduled ->) published, plus failed and archived.
 * "Approved" is a decision by a person; "published" is the only state the public API serves.
 */
export const STATUSES = ['researching', 'generating', 'draft', 'in_review', 'approved', 'scheduled', 'published', 'failed', 'archived'] as const;
export type Status = (typeof STATUSES)[number];
export const isStatus = (v: unknown): v is Status => typeof v === 'string' && (STATUSES as readonly string[]).includes(v);

export const TRANSITIONS = ['submit_review', 'request_changes', 'approve', 'schedule', 'unschedule', 'publish', 'unpublish', 'archive', 'restore', 'retry'] as const;
export type Transition = (typeof TRANSITIONS)[number];
export const isTransition = (v: unknown): v is Transition => typeof v === 'string' && (TRANSITIONS as readonly string[]).includes(v);

interface Rule { from: Status[]; to: Status; needs: Action }
export const RULES: Record<Transition, Rule> = {
  submit_review:   { from: ['draft', 'failed'], to: 'in_review', needs: 'content.edit' },
  request_changes: { from: ['in_review', 'approved'], to: 'draft', needs: 'content.edit' },
  approve:         { from: ['draft', 'in_review'], to: 'approved', needs: 'content.publish' },
  schedule:        { from: ['approved'], to: 'scheduled', needs: 'content.publish' },
  unschedule:      { from: ['scheduled'], to: 'approved', needs: 'content.publish' },
  publish:         { from: ['approved', 'scheduled'], to: 'published', needs: 'content.publish' },
  unpublish:       { from: ['published'], to: 'draft', needs: 'content.publish' },
  archive:         { from: ['researching', 'generating', 'draft', 'in_review', 'approved', 'scheduled', 'published', 'failed'], to: 'archived', needs: 'content.edit' },
  restore:         { from: ['archived'], to: 'draft', needs: 'content.edit' },
  retry:           { from: ['failed'], to: 'draft', needs: 'content.edit' },
};
/** Archiving a live article takes it off the API, so it needs the publish permission, not just edit. */
export const permissionFor = (t: Transition, from: Status): Action => (t === 'archive' && from === 'published' ? 'content.publish' : RULES[t].needs);

export function check(t: Transition, from: Status, mode: PublishMode): { ok: true; to: Status } | { ok: false; error: string } {
  const r = RULES[t];
  if (!r.from.includes(from)) return { ok: false, error: `An article that is ${from.replace('_', ' ')} cannot be ${t.replace('_', ' ')}d.` };
  if (t === 'schedule' && mode === 'manual') return { ok: false, error: 'Scheduling is switched off. Publishing mode is "Manual approval": publish approved articles yourself, or change the mode in settings.' };
  return { ok: true, to: r.to };
}

/** Editing the words of an article that was approved or scheduled withdraws the approval: what was approved is what goes live. */
export const statusAfterEdit = (s: Status): Status => (s === 'approved' || s === 'scheduled' || s === 'in_review' ? 'draft' : s);

/** What an article needs before it can go live, in plain sentences. */
export function readiness(p: { title: string; slug: string; excerpt: string; textLength: number }): string[] {
  const out: string[] = [];
  if (!p.title.trim()) out.push('Add a title.');
  if (!p.slug) out.push('Add a URL slug.');
  if (!p.excerpt.trim()) out.push('Add a short summary (excerpt).');
  if (p.textLength < 200) out.push('The article body is too short to publish (under 200 characters).');
  return out;
}

/** Autopilot may only publish what has PASSED the quality review. Until the review exists (phase 4) nothing qualifies. */
export const passedQuality = (report: unknown): boolean => !!report && typeof report === 'object' && (report as { passed?: unknown }).passed === true;
