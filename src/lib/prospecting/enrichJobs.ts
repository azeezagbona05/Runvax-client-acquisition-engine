import { recordAuditSafe } from '@/lib/audit/service';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { emailStatusOf, runEngine } from '@/lib/emailEngineApp';
import { estimateOf, planEnrichment, stateOf, type EnrichKind } from './enrichPlan';

/**
 * The enrichment work queue, on the existing database (same rules as the content and knowledge queues):
 *  - one OPEN job per list and kind (openKey), so pressing the button twice never queues the work twice;
 *  - progress is stored per record (EnrichmentItem), so a retry, a crashed worker or a second tick only does what is not done yet;
 *  - claiming is one conditional UPDATE with a lease, so two workers never run the same job;
 *  - writes to the saved list only fill a blank or upgrade an unverified address, never replace a better fact.
 */
export const LEASE_MS = 90_000;
export const MAX_ITEMS_PER_JOB = 2_000;
export const MAX_OPEN_JOBS_PER_ORG = 5;
export const MAX_ITEM_ATTEMPTS = 2;
const CONCURRENCY = 3;
export const openKeyOf = (orgId: string, listId: string, kind: string) => `${orgId}:${listId}:${kind}`.slice(0, 120);

type Job = { id: string; orgId: string; listId: string; kind: string; status: string; total: number; openKey: string | null };

export async function startJob(o: { orgId: string; userId: string; listId: string; kind: EnrichKind }) {
  const items = await prisma.leadListItem.findMany({ where: { listId: o.listId, orgId: o.orgId }, take: 20_000, select: { id: true, kind: true, website: true, domain: true, email: true, emailStatus: true } });
  const plan = planEnrichment(items, o.kind);
  const estimate = estimateOf(o.kind, plan, MAX_ITEMS_PER_JOB);
  if (!estimate.willProcess) return { ok: false as const, reason: 'nothing_to_do' as const, estimate };
  const openKey = openKeyOf(o.orgId, o.listId, o.kind);
  const existing = await prisma.enrichmentJob.findUnique({ where: { openKey } });
  if (existing) return { ok: true as const, created: false, job: existing as Job, estimate };
  if ((await prisma.enrichmentJob.count({ where: { orgId: o.orgId, status: { in: ['queued', 'running'] } } })) >= MAX_OPEN_JOBS_PER_ORG) return { ok: false as const, reason: 'too_many_open' as const, estimate };
  let job: Job;
  try { job = (await prisma.enrichmentJob.create({ data: { orgId: o.orgId, listId: o.listId, createdById: o.userId, kind: o.kind, openKey, total: estimate.willProcess, estimate: estimate as unknown as Prisma.InputJsonValue } })) as Job; }
  catch (e) {
    if ((e as { code?: string }).code === 'P2002') { const open = await prisma.enrichmentJob.findUnique({ where: { openKey } }); if (open) return { ok: true as const, created: false, job: open as Job, estimate }; }
    throw e;
  }
  try { await prisma.enrichmentItem.createMany({ data: plan.eligible.slice(0, MAX_ITEMS_PER_JOB).map((itemId) => ({ jobId: job.id, orgId: o.orgId, itemId })), skipDuplicates: true }); }
  catch (e) { await prisma.enrichmentJob.delete({ where: { id: job.id } }).catch(() => {}); throw e; }
  return { ok: true as const, created: true, job, estimate };
}

/** Takes one due job (optionally one specific job of one organization). Null when there is nothing to run. */
export async function claim(o: { orgId?: string; jobId?: string; now?: Date } = {}): Promise<Job | null> {
  const now = o.now ?? new Date();
  const where = { ...(o.orgId ? { orgId: o.orgId } : {}), ...(o.jobId ? { id: o.jobId } : {}), OR: [{ status: 'queued', runAfter: { lte: now } }, { status: 'running', lockedUntil: { lt: now } }] };
  for (let i = 0; i < 5; i++) {
    const j = await prisma.enrichmentJob.findFirst({ where, orderBy: { runAfter: 'asc' } });
    if (!j) return null;
    const got = await prisma.enrichmentJob.updateMany({ where: { id: j.id, OR: [{ status: 'queued' }, { status: 'running', lockedUntil: { lt: now } }] }, data: { status: 'running', lockedUntil: new Date(now.getTime() + LEASE_MS) } });
    if (got.count) return (await prisma.enrichmentJob.findUnique({ where: { id: j.id } })) as Job | null;
  }
  return null;
}

type Outcome = { outcome: 'found' | 'not_found' | 'verified' | 'unverified' | 'invalid' | 'skipped'; result: Prisma.InputJsonValue };

/** Does the work for one saved record. Throws when the attempt should be retried. */
async function work(job: Job, itemId: string): Promise<Outcome> {
  const it = await prisma.leadListItem.findFirst({ where: { id: itemId, orgId: job.orgId, listId: job.listId } });
  if (!it) return { outcome: 'skipped', result: { note: 'The record was removed from the list.' } };
  if (job.kind === 'find_email') {
    if (it.email) return { outcome: 'skipped', result: { note: 'It already has an email.' } };
    const site = it.website || it.domain;
    if (!site) return { outcome: 'skipped', result: { note: 'It has no website.' } };
    const r = await runEngine(site);
    if (!r) throw new Error('The website did not respond in time.');
    const usable = r.discovered.filter((e) => !['INVALID', 'DISPOSABLE'].includes(e.verification.status));
    usable.sort((a, b) => Number(!!b.onSiteDomain) - Number(!!a.onSiteDomain) || b.verification.confidence - a.verification.confidence);
    const best = usable[0];
    if (!best) return { outcome: 'not_found', result: { method: 'website', note: 'The site publishes no usable address.' } };
    const state = stateOf(best.verification.status);
    const wrote = await prisma.leadListItem.updateMany({ where: { id: it.id, orgId: job.orgId, email: null }, data: { email: best.email.toLowerCase(), emailStatus: state, emailBasis: 'published' } });
    return { outcome: wrote.count ? 'found' : 'skipped', result: { email: best.email.toLowerCase(), engineStatus: best.verification.status, status: state, basis: 'published', method: 'website', sourceUrl: best.sources[0]?.url ?? null, checkedAt: new Date().toISOString() } };
  }
  if (!it.email) return { outcome: 'skipped', result: { note: 'It has no email.' } };
  if (it.emailStatus === 'verified' || it.emailStatus === 'invalid') return { outcome: 'skipped', result: { note: 'It was already checked.' } };
  const s = await emailStatusOf(it.email, it.emailBasis === 'published');
  const state = stateOf(s.status);
  await prisma.leadListItem.updateMany({ where: { id: it.id, orgId: job.orgId, email: it.email, OR: [{ emailStatus: null }, { emailStatus: 'unverified' }] }, data: { emailStatus: state } });
  return { outcome: state, result: { email: it.email, engineStatus: s.status, status: state, note: s.statusNote ?? null, method: 'dns', checkedAt: new Date().toISOString() } };
}

/** Works through one claimed job until it is done, cancelled or the time budget runs out (then it is released to carry on later). */
export async function runJob(job: Job, budgetMs: number): Promise<'done' | 'released' | 'canceled'> {
  const t0 = Date.now();
  const tried = new Set<string>(); // an item that failed is retried in a LATER run, not again straight away
  for (;;) {
    const live = await prisma.enrichmentJob.findUnique({ where: { id: job.id } });
    if (!live || live.status !== 'running') return 'canceled';
    if (Date.now() - t0 > budgetMs) { await prisma.enrichmentJob.updateMany({ where: { id: job.id, status: 'running' }, data: { status: 'queued', lockedUntil: null, runAfter: new Date() } }); return 'released'; }
    const batch = ((await prisma.enrichmentItem.findMany({ where: { jobId: job.id, status: 'pending' }, take: 25 })) as Array<{ id: string; itemId: string; attempts: number }>).filter((x) => !tried.has(x.id)).slice(0, CONCURRENCY);
    if (!batch.length) break;
    await Promise.all(batch.map(async (row) => {
      tried.add(row.id);
      try {
        const r = await work(job, row.itemId);
        await prisma.enrichmentItem.update({ where: { id: row.id }, data: { status: 'done', outcome: r.outcome, result: r.result, error: null, attempts: row.attempts + 1 } });
      } catch (e) {
        const attempts = row.attempts + 1;
        await prisma.enrichmentItem.update({ where: { id: row.id }, data: { status: attempts >= MAX_ITEM_ATTEMPTS ? 'failed' : 'pending', attempts, error: (e instanceof Error ? e.message : String(e)).slice(0, 290) } });
      }
    }));
    await prisma.enrichmentJob.updateMany({ where: { id: job.id, status: 'running' }, data: { lockedUntil: new Date(Date.now() + LEASE_MS) } });
  }
  const left = await prisma.enrichmentItem.count({ where: { jobId: job.id, status: 'pending' } });
  if (left) { await prisma.enrichmentJob.updateMany({ where: { id: job.id, status: 'running' }, data: { status: 'queued', lockedUntil: null, runAfter: new Date(Date.now() + 60_000) } }); return 'released'; }
  const failed = await prisma.enrichmentItem.count({ where: { jobId: job.id, status: 'failed' } });
  await prisma.enrichmentJob.updateMany({ where: { id: job.id, status: 'running' }, data: { status: 'done', openKey: null, lockedUntil: null, finishedAt: new Date(), error: failed ? `${failed} could not be processed. You can retry them.` : null } });
  const total = await prisma.enrichmentItem.count({ where: { jobId: job.id } });
  const verify = job.kind === 'verify_email';
  await recordAuditSafe(prisma, { orgId: job.orgId, actorType: 'automation', actorId: job.id, actorLabel: verify ? 'Email verification' : 'Email enrichment', action: verify ? 'agent.verification.completed' : 'agent.enrichment.completed', outcome: failed && failed >= total ? 'failure' : 'success', targetType: 'lead_list', targetId: job.listId, meta: { processed: total - failed, failed }, run: { id: job.id, initiated: 'manual', approval: 'not_required' }, dedupeKey: `enrichjob:${job.id}:done` });
  return 'done';
}

/** One worker pass (the cron, or the page asking for progress): claims a due job and works on it for about `budgetMs`. */
export async function tick(o: { orgId?: string; jobId?: string; budgetMs?: number } = {}) {
  const job = await claim(o);
  if (!job) return { ran: false as const };
  return { ran: true as const, jobId: job.id, state: await runJob(job, o.budgetMs ?? 45_000) };
}

export async function progressOf(orgId: string, jobId: string) {
  const job = await prisma.enrichmentJob.findFirst({ where: { id: jobId, orgId } });
  if (!job) return null;
  const rows = (await prisma.enrichmentItem.findMany({ where: { jobId }, take: MAX_ITEMS_PER_JOB + 1, select: { status: true, outcome: true } })) as Array<{ status: string; outcome: string | null }>;
  const count = (f: (r: { status: string; outcome: string | null }) => boolean) => rows.filter(f).length;
  return {
    id: job.id, listId: job.listId, kind: job.kind, status: job.status, total: job.total, error: job.error ?? null, createdAt: job.createdAt, finishedAt: job.finishedAt ?? null,
    processed: count((r) => r.status === 'done'), pending: count((r) => r.status === 'pending'), failed: count((r) => r.status === 'failed'),
    found: count((r) => r.outcome === 'found'), notFound: count((r) => r.outcome === 'not_found'), verified: count((r) => r.outcome === 'verified'), unverified: count((r) => r.outcome === 'unverified'), invalid: count((r) => r.outcome === 'invalid'), skipped: count((r) => r.outcome === 'skipped'),
    estimate: job.estimate ?? null,
  };
}

export async function listJobs(orgId: string, listId: string) {
  const jobs = (await prisma.enrichmentJob.findMany({ where: { orgId, listId }, orderBy: { createdAt: 'desc' }, take: 6 })) as Job[];
  return (await Promise.all(jobs.map((j) => progressOf(orgId, j.id)))).filter(Boolean);
}

export async function cancelJob(orgId: string, jobId: string): Promise<boolean> {
  return (await prisma.enrichmentJob.updateMany({ where: { id: jobId, orgId, status: { in: ['queued', 'running'] } }, data: { status: 'canceled', openKey: null, lockedUntil: null, finishedAt: new Date() } })).count > 0;
}

/** Puts the records that failed (and only those) back in the queue. Done records are never redone. */
export async function retryFailed(orgId: string, jobId: string): Promise<'ok' | 'not_found' | 'busy' | 'nothing'> {
  const job = (await prisma.enrichmentJob.findFirst({ where: { id: jobId, orgId, status: { in: ['done', 'failed', 'canceled'] } } })) as Job | null;
  if (!job) return 'not_found';
  const pendingOrFailed = await prisma.enrichmentItem.count({ where: { jobId, status: { in: ['failed', 'pending'] } } });
  if (!pendingOrFailed) return 'nothing';
  try { await prisma.enrichmentJob.update({ where: { id: jobId }, data: { status: 'queued', openKey: openKeyOf(orgId, job.listId, job.kind), runAfter: new Date(), lockedUntil: null, finishedAt: null, error: null } }); }
  catch (e) { if ((e as { code?: string }).code === 'P2002') return 'busy'; throw e; }
  await prisma.enrichmentItem.updateMany({ where: { jobId, status: 'failed' }, data: { status: 'pending', attempts: 0, error: null } });
  return 'ok';
}
