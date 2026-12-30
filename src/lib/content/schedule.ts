import { prisma } from '@/lib/prisma';
import { auditOrg } from '@/lib/org/audit';
import { htmlToText } from '@/lib/agents/html';
import { sanitizeConfig, type VisibilityConfig } from '@/lib/agents/kinds';
import { passedQuality, readiness } from './lifecycle';
import { deliverDue, emitPostEvent, pruneDeliveries } from './webhooks';
import { pruneRequestLogs } from './analytics';

/**
 * Time-based publishing. Safe to run from anywhere at any time (the cron, a request, two at once): every move is a conditional UPDATE
 * on the status the row had when it was read, so one article can only be published once and only one caller gets credit for it.
 */
export async function promoteDue(o: { orgId?: string; now?: Date; limit?: number } = {}): Promise<{ published: number; failed: number }> {
  const now = o.now ?? new Date(); let published = 0, failed = 0;
  const due = await prisma.blogPost.findMany({ where: { status: 'scheduled', scheduledFor: { lte: now }, ...(o.orgId ? { orgId: o.orgId } : { org: { status: 'active' } }) }, orderBy: { scheduledFor: 'asc' }, take: o.limit ?? 50 });
  for (const p of due) {
    const issues = readiness({ title: p.title, slug: p.slug, excerpt: p.excerpt, textLength: htmlToText(p.contentHtml).length });
    if (issues.length) {
      const r = await prisma.blogPost.updateMany({ where: { id: p.id, status: 'scheduled' }, data: { status: 'failed', internalNotes: `Could not publish on schedule: ${issues.join(' ')}`.slice(0, 4000) } });
      if (r.count) { failed++; await auditOrg(prisma, { orgId: p.orgId, actorType: 'system', action: 'content.post.failed', targetType: 'blog_post', targetId: p.id, meta: { reason: 'not ready at scheduled time' } }); }
      continue;
    }
    const r = await prisma.blogPost.updateMany({ where: { id: p.id, status: 'scheduled', scheduledFor: { lte: now } }, data: { status: 'published', publishedAt: p.scheduledFor ?? now, scheduledFor: null } });
    if (r.count) { published++; await emitPostEvent(p.orgId, p.id, 'post.published'); await auditOrg(prisma, { orgId: p.orgId, actorType: 'system', action: 'content.post.publish', targetType: 'blog_post', targetId: p.id, meta: { from: 'scheduled', to: 'published', by: 'schedule' } }); }
  }
  return { published, failed };
}

/**
 * Autopilot: for organizations in autopilot mode (and not paused), publish at most ONE article per tick that has PASSED its quality review,
 * and never beyond the organization's weekly limit. Articles that have not passed stay in review for a person.
 */
export async function autopilotSweep(o: { now?: Date } = {}): Promise<{ published: number }> {
  const now = o.now ?? new Date(); let published = 0;
  const agents = await prisma.customAgent.findMany({ where: { kind: 'visibility', status: 'active', orgId: { not: null }, config: { path: '$.publishMode', equals: 'autopilot' } }, take: 200 });
  for (const a of agents) {
    const cfg = sanitizeConfig('visibility', a.config) as VisibilityConfig;
    if (!a.orgId || cfg.publishMode !== 'autopilot' || cfg.autopilotPaused) continue;
    const org = await prisma.organization.findUnique({ where: { id: a.orgId }, select: { status: true } });
    if (org?.status !== 'active') continue;
    const week = new Date(now.getTime() - 7 * 86_400_000);
    const used = await prisma.blogPost.count({ where: { orgId: a.orgId, OR: [{ status: 'published', publishedAt: { gte: week } }, { status: 'scheduled' }] } });
    if (used >= cfg.weeklyCap) continue;
    const cands = await prisma.blogPost.findMany({ where: { orgId: a.orgId, agentId: a.id, status: { in: ['draft', 'in_review'] } }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], take: 20 });
    const p = cands.find((c) => passedQuality(c.qualityReport) && !readiness({ title: c.title, slug: c.slug, excerpt: c.excerpt, textLength: htmlToText(c.contentHtml).length }).length);
    if (!p) continue;
    const r = await prisma.blogPost.updateMany({ where: { id: p.id, status: p.status }, data: { status: 'published', publishedAt: now, scheduledFor: null } });
    if (r.count) { published++; await emitPostEvent(a.orgId, p.id, 'post.published'); await auditOrg(prisma, { orgId: a.orgId, actorType: 'system', action: 'content.post.publish', targetType: 'blog_post', targetId: p.id, meta: { from: p.status, to: 'published', by: 'autopilot' } }); }
  }
  return { published };
}

/** The whole tick (publishing, autopilot, webhook delivery) stops starting new work once this much time has passed. `budgetMs` is the total, not just the webhook part. */
export const TICK_BUDGET_MS = 30_000;

export async function runContentTick(now = new Date(), o: { budgetMs?: number } = {}) {
  const t0 = Date.now(), total = o.budgetMs ?? TICK_BUDGET_MS;
  const due = await promoteDue({ now });
  const auto = await autopilotSweep({ now });
  // A delivery can take up to 8 seconds, so deliverDue only starts one while it can still finish inside what is left.
  const hooks = await deliverDue({ budgetMs: Math.max(0, total - (Date.now() - t0)) }).catch(() => ({ delivered: 0, retry: 0, dead: 0 }));
  if (now.getUTCHours() === 3) { await pruneDeliveries(now).catch(() => 0); await pruneRequestLogs(now).catch(() => 0); }
  return { scheduledPublished: due.published, scheduledFailed: due.failed, autopilotPublished: auto.published, webhooks: hooks };
}
