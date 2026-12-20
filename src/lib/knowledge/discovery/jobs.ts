import type { KnowledgeJob, Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import type { SourceRef } from './store';

/**
 * The knowledge scanner's work queue, on the existing database (no new infrastructure).
 *  - enqueueScan is idempotent: a source never has two scans waiting or running.
 *  - claimJob takes one due job with a lease; the claim is a single conditional UPDATE, so two ticks (cron, a user's request, an external
 *    scheduler) can never run the same job. A job whose lease expired (the tick died) becomes claimable again.
 *  - A job that makes progress and has more to do goes back to "queued" without using up an attempt; only failures count, up to MAX_ATTEMPTS.
 */
export const LEASE_MS = 90_000;
export const MAX_ATTEMPTS = 3;
export type ScanTrigger = 'initial' | 'scheduled' | 'manual' | 'retry';
export interface ScanPayload { trigger: ScanTrigger; scanId?: string; step?: 'discover' | 'pages'; pending?: string[]; depths?: Record<string, number>; llmLeft?: number; done?: number; retryFailed?: boolean; startedAt?: number }

export const payloadOf = (job: Pick<KnowledgeJob, 'payload'>): ScanPayload => ((job.payload && typeof job.payload === 'object' ? job.payload : {}) as unknown as ScanPayload);

export async function enqueueScan(src: SourceRef, trigger: ScanTrigger, extra: Partial<ScanPayload> = {}, runAfter = new Date()): Promise<{ job: KnowledgeJob; created: boolean }> {
  const open = await prisma.knowledgeJob.findFirst({ where: { sourceId: src.id, type: 'scan', status: { in: ['queued', 'running'] } }, orderBy: { createdAt: 'asc' } });
  if (open) {
    // A manual or retry request upgrades a waiting scheduled scan (it asks for more), but never starts a second one.
    if (open.status === 'queued' && trigger !== 'scheduled' && payloadOf(open).trigger === 'scheduled') {
      const job = await prisma.knowledgeJob.update({ where: { id: open.id }, data: { runAfter, payload: { ...payloadOf(open), trigger, ...extra } as unknown as Prisma.InputJsonValue } });
      return { job, created: false };
    }
    return { job: open, created: false };
  }
  const job = await prisma.knowledgeJob.create({ data: { sourceId: src.id, orgId: src.orgId, type: 'scan', runAfter, payload: { trigger, ...extra } as unknown as Prisma.InputJsonValue } });
  return { job, created: true };
}

/** Claims the oldest due job, or null. `onlySource` limits it to one source (a user asking for their own scan to continue). */
export async function claimJob(now: Date, opts: { onlySource?: string; leaseMs?: number } = {}): Promise<KnowledgeJob | null> {
  for (let tries = 0; tries < 5; tries++) {
    const cand = await prisma.knowledgeJob.findFirst({
      where: { ...(opts.onlySource ? { sourceId: opts.onlySource } : {}), OR: [{ status: 'queued', runAfter: { lte: now } }, { status: 'running', lockedUntil: { lt: now } }] },
      orderBy: [{ runAfter: 'asc' }, { createdAt: 'asc' }],
    });
    if (!cand) return null;
    const won = await prisma.knowledgeJob.updateMany({
      where: { id: cand.id, OR: [{ status: 'queued', runAfter: { lte: now } }, { status: 'running', lockedUntil: { lt: now } }] },
      data: { status: 'running', lockedUntil: new Date(now.getTime() + (opts.leaseMs ?? LEASE_MS)), attempts: { increment: 1 } },
    });
    if (won.count === 1) return prisma.knowledgeJob.findUnique({ where: { id: cand.id } });
  }
  return null;
}

/** Keeps the lease while a long job is still working. */
export const extendLease = (id: string, now: Date, leaseMs = LEASE_MS) => prisma.knowledgeJob.updateMany({ where: { id, status: 'running' }, data: { lockedUntil: new Date(now.getTime() + leaseMs) } });
export const savePayload = (id: string, payload: ScanPayload) => prisma.knowledgeJob.update({ where: { id }, data: { payload: payload as unknown as Prisma.InputJsonValue } });
export const finishJob = (id: string) => prisma.knowledgeJob.update({ where: { id }, data: { status: 'done', lockedUntil: null, error: null } });
/** More to do: back to the queue, no attempt used. */
export const continueJob = (id: string, payload: ScanPayload, runAfter: Date) => prisma.knowledgeJob.update({ where: { id }, data: { status: 'queued', lockedUntil: null, runAfter, attempts: 0, payload: payload as unknown as Prisma.InputJsonValue } });
/** A failure: retried later with a growing delay until the attempts are used up. */
export async function failJob(job: KnowledgeJob, error: string, now: Date): Promise<'retry' | 'failed'> {
  const msg = error.slice(0, 300);
  if (job.attempts >= MAX_ATTEMPTS) { await prisma.knowledgeJob.update({ where: { id: job.id }, data: { status: 'failed', lockedUntil: null, error: msg } }); return 'failed'; }
  await prisma.knowledgeJob.update({ where: { id: job.id }, data: { status: 'queued', lockedUntil: null, error: msg, runAfter: new Date(now.getTime() + 10 * 60_000 * 4 ** (job.attempts - 1)) } });
  return 'retry';
}
