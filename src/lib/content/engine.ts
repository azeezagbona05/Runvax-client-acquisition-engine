import type { ContentJob, CustomAgent, Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { auditOrg } from '@/lib/org/audit';
import { personalOrgIdOf } from '@/lib/org/scope';
import { aiConfigured, NoAi } from './ai';
import { entitled, loadContext } from './context';
import { buildBrief, writeArticle, type Article, type Brief } from './generate';
import { claim, enqueue, fail, finish, release } from './jobs';
import { runAuditStep, startAudit } from '@/lib/seo/audit';
import { discoverKeywords, mapKeywords } from '@/lib/seo/keywords';
import { orgAgent } from './mode';
import { discoverOpportunities } from './opportunities';
import { reviewArticle, revisionNotes, type QualityReport } from './review';
import { setTerms, uniqueSlug, SAVE_TX } from './posts';
import { slugify } from '@/lib/agents/html';

/** How many unreviewed AI articles may wait before the agent stops writing more. Quality over quota: a pile nobody reads helps no one. */
export const MAX_BACKLOG = 5;
const MIN_OPEN_TOPICS = 3;
type Out = Prisma.InputJsonValue;

const reviewCtx = (ctx: Awaited<ReturnType<typeof loadContext>> & object, topic: string, selfId?: string) => ({
  businessName: ctx.cfg.business.name, about: ctx.cfg.business.about, keywords: ctx.cfg.keywords, topic, sourceText: ctx.sourceText,
  existing: ctx.existing.filter((e) => e.id !== selfId), pages: ctx.pages, siteHosts: ctx.siteHosts,
});

async function agentFor(orgId: string): Promise<CustomAgent | null> { const a = await orgAgent(orgId); return a && a.kind === 'visibility' ? a : null; }

/** Finds topics, then (when asked) queues the writing of the best ones. */
async function runDiscover(job: ContentJob): Promise<Out> {
  const agent = await agentFor(job.orgId); if (!agent) return { skipped: 'no_agent' };
  const ctx = await loadContext(agent, job.orgId, ''); if (!ctx) return { skipped: 'no_user' };
  if (!entitled(ctx.user)) return { skipped: 'plan' };
  const r = await discoverOpportunities(ctx);
  const write = Math.max(0, Math.min(3, Number((job.payload as { write?: number } | null)?.write) || 0));
  let queued = 0;
  if (write && aiConfigured()) queued = await queueWrites(job.orgId, write);
  return { created: r.created, source: r.source, notice: r.notice ?? null, queuedWrites: queued };
}

async function queueWrites(orgId: string, n: number): Promise<number> {
  const opps = await prisma.contentOpportunity.findMany({ where: { orgId, status: { in: ['new', 'briefed'] } }, orderBy: { createdAt: 'asc' }, take: n });
  let q = 0; for (const o of opps) if ((await enqueue(orgId, 'generate', o.id, { opportunityId: o.id })).created) q++;
  return q;
}

/** Brief -> article -> quality review -> (one automatic revision if it fails) -> a draft in review, or a draft returned for revision. */
async function runGenerate(job: ContentJob): Promise<Out> {
  const oppId = (job.payload as { opportunityId?: string } | null)?.opportunityId;
  const opp = oppId ? await prisma.contentOpportunity.findFirst({ where: { id: oppId, orgId: job.orgId } }) : null;
  if (!opp || opp.status === 'written' || opp.status === 'dismissed') return { skipped: 'not_needed' };
  const agent = await agentFor(job.orgId); if (!agent) return { skipped: 'no_agent' };
  const ctx = await loadContext(agent, job.orgId, `${opp.topic} ${opp.keyword}`); if (!ctx) return { skipped: 'no_user' };
  if (!entitled(ctx.user)) return { skipped: 'plan' };
  if (!aiConfigured()) return { skipped: 'no_ai' };

  let post = opp.postId ? await prisma.blogPost.findFirst({ where: { id: opp.postId, orgId: job.orgId } }) : null;
  const fresh = !post;
  if (!post) post = await prisma.blogPost.create({ data: { orgId: job.orgId, agentId: agent.id, slug: await uniqueSlug(job.orgId, slugify(opp.topic, 120)), title: opp.topic.slice(0, 190), excerpt: '', contentHtml: '', status: 'generating', source: 'ai', primaryKeyword: opp.keyword, searchIntent: opp.intent } });
  else await prisma.blogPost.update({ where: { id: post.id }, data: { status: 'generating' } });
  await prisma.contentOpportunity.update({ where: { id: opp.id }, data: { status: 'queued', postId: post.id } });
  const postId = post.id;
  // Writing keeps the database idle for a long time and the host drops idle connections. A read is safe to retry (see prismaTuning), so it reconnects before we write.
  const wake = () => prisma.blogPost.findUnique({ where: { id: postId }, select: { id: true } });

  try {
    const brief = (opp.brief as unknown as Brief | null) ?? await buildBrief(opp, ctx);
    if (!opp.brief) await prisma.contentOpportunity.update({ where: { id: opp.id }, data: { brief: brief as unknown as Prisma.InputJsonValue } });
    let art: Article = await writeArticle(brief, ctx);
    const review = (a: Article) => reviewArticle({ title: a.title, excerpt: a.excerpt, contentHtml: a.contentHtml, seoTitle: a.seoTitle, metaDescription: a.metaDescription, primaryKeyword: brief.primaryKeyword, featuredImageUrl: null, featuredImageAlt: a.featuredImageAlt, source: 'ai' }, reviewCtx(ctx, `${opp.topic} ${opp.keyword}`, postId));
    let report: QualityReport = review(art), revisions = 0;
    if (!report.passed && revisionNotes(report).length) {
      try { const next = await writeArticle(brief, ctx, { fixes: revisionNotes(report), previous: art }); const r2 = review(next); revisions = 1; if (r2.passed || r2.score >= report.score) { art = next; report = r2; } }
      catch (e) { if (!(e instanceof NoAi)) console.error('[content] revision failed:', e instanceof Error ? e.message.slice(0, 160) : 'error'); }
    }
    report = { ...report, revisions };
    await wake();
    const slug = await uniqueSlug(job.orgId, slugify(art.title, 120), postId);
    await prisma.$transaction(async (tx) => {
      await tx.blogPost.update({ where: { id: postId }, data: {
        slug, title: art.title, excerpt: art.excerpt, contentHtml: art.contentHtml, seoTitle: art.seoTitle || null, metaDescription: art.metaDescription || null, primaryKeyword: brief.primaryKeyword, secondaryKeywords: art.secondaryKeywords,
        searchIntent: brief.intent, featuredImageAlt: art.featuredImageAlt, schemaJson: (art.schemaJson ?? undefined) as Prisma.InputJsonValue | undefined, readingMinutes: Math.max(1, Math.round(art.contentHtml.replace(/<[^>]+>/g, ' ').split(/\s+/).filter(Boolean).length / 220)),
        qualityReport: report as unknown as Prisma.InputJsonValue, status: report.passed ? 'in_review' : 'draft', source: 'ai',
        internalNotes: report.passed ? null : `Returned for revision after review: ${revisionNotes(report).join(' | ')}`.slice(0, 4000),
      } });
      await setTerms(tx, job.orgId, postId, art.categories, art.tags);
      await tx.contentOpportunity.update({ where: { id: opp.id }, data: { status: 'written' } });
      await auditOrg(tx, { orgId: job.orgId, actorType: 'system', action: 'content.post.generate', targetType: 'blog_post', targetId: postId, meta: { passed: report.passed, score: report.score, revisions } });
    }, SAVE_TX);
    return { postId, passed: report.passed, score: report.score, revisions };
  } catch (e) {
    await wake().catch(() => undefined);
    if (e instanceof NoAi) {
      // Not a failure: there is simply no AI to use right now. Put everything back so the next run tries again.
      if (fresh) await prisma.blogPost.deleteMany({ where: { id: postId, status: 'generating', contentHtml: '' } }); else await prisma.blogPost.updateMany({ where: { id: postId, status: 'generating' }, data: { status: 'failed' } });
      await prisma.contentOpportunity.update({ where: { id: opp.id }, data: { status: opp.brief ? 'briefed' : 'new', postId: fresh ? null : postId } });
      return { skipped: e.reason };
    }
    await prisma.blogPost.updateMany({ where: { id: postId, status: 'generating' }, data: { status: 'failed', internalNotes: `Writing failed: ${(e instanceof Error ? e.message : 'error').slice(0, 300)}` } }).catch(() => undefined);
    throw e;
  }
}

/** One slice of a website audit. A long audit hands the job back (without using an attempt) and carries on in the next slice. */
async function runSeoAudit(job: ContentJob): Promise<Out | 'more'> {
  const r = await runAuditStep(job);
  if (!r.done) { await release(job.id); return 'more'; }
  await mapKeywords(job.orgId).catch(() => undefined);
  return { audit: r.note ?? 'done' };
}
async function runKeywords(job: ContentJob): Promise<Out> {
  const agent = await agentFor(job.orgId); if (!agent) return { skipped: 'no_agent' };
  const ctx = await loadContext(agent, job.orgId, ''); if (!ctx) return { skipped: 'no_user' };
  const r = await discoverKeywords(ctx);
  return { created: r.created, source: r.source, notice: r.notice ?? null };
}

export async function runJob(job: ContentJob): Promise<'done' | 'retry' | 'failed' | 'more'> {
  try {
    const out = job.type === 'discover' ? await runDiscover(job) : job.type === 'seo_audit' ? await runSeoAudit(job) : job.type === 'keywords' ? await runKeywords(job) : await runGenerate(job);
    if (out === 'more') return 'more';
    await finish(job.id, out); return 'done';
  } catch (e) { console.error('[content-job]', job.type, job.id, e instanceof Error ? e.message.slice(0, 200) : e); return fail(job, e); }
}

/** Works through due jobs until the time budget is nearly used. Safe to run from several places at once: a job is leased to one runner. */
export async function drain(o: { orgId?: string; budgetMs?: number; perJobMs?: number } = {}): Promise<{ ran: number; done: number; retry: number; failed: number; more: number }> {
  const start = Date.now(), budget = o.budgetMs ?? 45_000, per = o.perJobMs ?? 30_000; const r = { ran: 0, done: 0, retry: 0, failed: 0, more: 0 };
  while (Date.now() - start + per <= budget) {
    const job = await claim({ orgId: o.orgId }); if (!job) break;
    r.ran++; r[await runJob(job)]++;
  }
  return r;
}

/** Rows stuck in "generating" (the worker died) become "failed" so a person sees them and can write again. */
export async function recoverStuck(now = new Date()): Promise<number> {
  const r = await prisma.blogPost.updateMany({ where: { status: { in: ['generating', 'researching'] }, updatedAt: { lt: new Date(now.getTime() - 45 * 60_000) } }, data: { status: 'failed', internalNotes: 'Writing did not finish. Use "Write again".' } });
  return r.count;
}

/**
 * One scheduled run for one agent (called from the daily agent run): keep a few topics ready, and queue up to `postsPerRun` articles,
 * but only while few unreviewed articles are waiting. Does nothing for unpaid or suspended accounts, inactive organizations, or without AI.
 */
export async function planRun(agent: CustomAgent): Promise<{ queued: number; reason?: string }> {
  const orgId = agent.orgId ?? (await personalOrgIdOf(agent.userId)); if (!orgId) return { queued: 0, reason: 'no_org' };
  const [org, user] = await Promise.all([prisma.organization.findUnique({ where: { id: orgId }, select: { status: true } }), prisma.user.findUnique({ where: { id: agent.userId }, select: { plan: true, isSuspended: true } })]);
  if (org?.status !== 'active' || !user || !entitled(user)) return { queued: 0, reason: 'not_entitled' };
  if (!aiConfigured()) return { queued: 0, reason: 'no_ai' };
  const cfgPostsPerRun = Math.min(3, Math.max(1, Number((agent.config as { postsPerRun?: number } | null)?.postsPerRun) || 1));
  const [backlog, open] = await Promise.all([
    prisma.blogPost.count({ where: { orgId, source: 'ai', status: { in: ['draft', 'in_review', 'generating'] } } }),
    prisma.contentOpportunity.count({ where: { orgId, status: { in: ['new', 'briefed'] } } }),
  ]);
  const room = Math.min(cfgPostsPerRun, MAX_BACKLOG - backlog);
  if (room <= 0) return { queued: 0, reason: 'backlog' };
  if (open < MIN_OPEN_TOPICS) return { queued: (await enqueue(orgId, 'discover', `auto-${new Date().toISOString().slice(0, 10)}`, { write: room })).created ? 1 : 0 };
  return { queued: await queueWrites(orgId, room) };
}

/** Starts the weekly website audit for an agent's organization when the last one is more than a week old. No AI is used, so it is free of plan limits. */
export async function planAudit(agent: CustomAgent): Promise<boolean> {
  const orgId = agent.orgId ?? (await personalOrgIdOf(agent.userId)); if (!orgId) return false;
  const url = ((agent.config as { business?: { url?: string } } | null)?.business?.url) ?? ''; if (!url) return false;
  const org = await prisma.organization.findUnique({ where: { id: orgId }, select: { status: true } }); if (org?.status !== 'active') return false;
  const last = await prisma.seoAudit.findFirst({ where: { orgId }, orderBy: { startedAt: 'desc' }, select: { startedAt: true } });
  if (last && Date.now() - last.startedAt.getTime() < 7 * 86_400_000) return false;
  const r = await startAudit(orgId, url, 'scheduled'); return 'audit' in r && r.started;
}
