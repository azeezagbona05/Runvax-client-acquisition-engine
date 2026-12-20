import { prisma } from '@/lib/prisma';
import { claimJob, enqueueScan, failJob } from './jobs';
import { refOf } from './manage';
import { PAGE_RESERVE_MS, failScan, runScanJob, type ScanDeps, type ScanOutcome } from './scanner';
import { LIVE_HTTP } from './http';
import { liveLlm } from './llmFacts';

/**
 * One tick of the knowledge scanner: queue the scans that are due, then work through queued jobs until the time budget is used.
 * A tick can be started by the daily cron, by a person asking for their own website to be read now (`onlySource`), or by an external
 * scheduler hitting the cron URL more often. They cannot collide: a job is leased, so only one tick works on it at a time.
 */
export const DEFAULT_BUDGET_MS = 50_000;
export const MAX_DUE_PER_TICK = 25;

export const liveScanDeps = (): ScanDeps => ({ http: LIVE_HTTP, process: { llm: liveLlm() } });

/** Queues a scheduled scan for each website whose next scan time has come. Skips suspended users and closed or suspended organizations. */
export async function enqueueDueScans(now: Date, limit = MAX_DUE_PER_TICK): Promise<number> {
  const due = await prisma.knowledgeSource.findMany({ where: { kind: 'website', nextScanAt: { lte: now }, user: { isSuspended: false } }, orderBy: { nextScanAt: 'asc' }, take: limit });
  const orgIds = Array.from(new Set(due.map((d) => d.orgId).filter((x): x is string => !!x)));
  const active = new Set((await prisma.organization.findMany({ where: { id: { in: orgIds }, status: 'active' }, select: { id: true } })).map((o) => o.id));
  let n = 0;
  for (const s of due) { if (s.orgId && !active.has(s.orgId)) continue; if ((await enqueueScan(refOf(s), 'scheduled')).created) n++; }
  return n;
}

export interface TickResult { queued: number; ran: ScanOutcome[]; errors: string[] }
export async function runTick(opts: { deps?: ScanDeps; budgetMs?: number; onlySource?: string; now?: Date } = {}): Promise<TickResult> {
  const deps = opts.deps ?? liveScanDeps(); const deadline = deps.http.now() + (opts.budgetMs ?? DEFAULT_BUDGET_MS);
  const queued = opts.onlySource ? 0 : await enqueueDueScans(opts.now ?? new Date());
  const ran: ScanOutcome[] = []; const errors: string[] = [];
  while (deps.http.now() < deadline - PAGE_RESERVE_MS) {
    const job = await claimJob(opts.now ?? new Date(), { onlySource: opts.onlySource });
    if (!job) break;
    try { ran.push(await runScanJob(job, deps, deadline)); }
    catch (e) {
      const msg = e instanceof Error ? e.message.slice(0, 250) : 'The scan stopped unexpectedly.'; errors.push(msg);
      // Retried with a growing delay; after the last attempt the scan is closed as failed and the source keeps what it had.
      if ((await failJob(job, msg, opts.now ?? new Date())) === 'failed') {
        const src = await prisma.knowledgeSource.findUnique({ where: { id: job.sourceId } }); const p = (job.payload ?? {}) as { scanId?: string };
        if (src && p.scanId) await failScan(job, src, p.scanId, 'The scan stopped unexpectedly. It will be tried again later.', !src.lastSuccessAt, 24, deps).catch(() => undefined);
        await prisma.knowledgeJob.update({ where: { id: job.id }, data: { status: 'failed', error: msg.slice(0, 300) } }); // failScan closes jobs as done; this one really failed
      }
    }
  }
  return { queued, ran, errors };
}
