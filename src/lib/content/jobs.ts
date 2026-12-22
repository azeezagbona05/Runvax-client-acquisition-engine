import { Prisma, type ContentJob } from '@prisma/client';
import { prisma } from '@/lib/prisma';

/**
 * The content pipeline's work queue, on the existing database. Same rules as the knowledge scanner's:
 *  - one OPEN job per openKey (a unique column that is cleared when the job ends), so the same work is never queued twice;
 *  - claiming is one conditional UPDATE with a lease, so two ticks can never run the same job; a dead tick's lease expires;
 *  - failures retry with a growing delay, up to MAX_ATTEMPTS, and the last error is kept for the person to see.
 */
export const LEASE_MS = 150_000;
export const MAX_ATTEMPTS = 3;
export type JobType = 'discover' | 'generate' | 'seo_audit' | 'keywords';

export async function enqueue(orgId: string, type: JobType, key: string, payload: Prisma.InputJsonValue = {}, runAfter = new Date()): Promise<{ job: ContentJob; created: boolean }> {
  const openKey = `${orgId}:${type}:${key}`.slice(0, 120);
  try { return { job: await prisma.contentJob.create({ data: { orgId, type, openKey, payload, runAfter } }), created: true }; } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
      const open = await prisma.contentJob.findUnique({ where: { openKey } });
      if (open) return { job: open, created: false };
    }
    throw e;
  }
}

/** Takes one due job (optionally only for one organization). Null when there is nothing to do. */
export async function claim(o: { orgId?: string; now?: Date } = {}): Promise<ContentJob | null> {
  const now = o.now ?? new Date();
  const where: Prisma.ContentJobWhereInput = { ...(o.orgId ? { orgId: o.orgId } : {}), OR: [{ status: 'queued', runAfter: { lte: now } }, { status: 'running', lockedUntil: { lt: now } }] };
  for (let i = 0; i < 5; i++) {
    const j = await prisma.contentJob.findFirst({ where, orderBy: { runAfter: 'asc' } });
    if (!j) return null;
    const got = await prisma.contentJob.updateMany({ where: { id: j.id, OR: [{ status: 'queued' }, { status: 'running', lockedUntil: { lt: now } }] }, data: { status: 'running', lockedUntil: new Date(now.getTime() + LEASE_MS), attempts: { increment: 1 } } });
    if (got.count) return prisma.contentJob.findUnique({ where: { id: j.id } });
  }
  return null;
}

export const finish = (id: string, result: Prisma.InputJsonValue) => prisma.contentJob.updateMany({ where: { id, status: 'running' }, data: { status: 'done', openKey: null, lockedUntil: null, result, error: null } });

export async function fail(job: ContentJob, error: unknown): Promise<'retry' | 'failed'> {
  const msg = (error instanceof Error ? error.message : String(error)).slice(0, 290);
  if (job.attempts >= MAX_ATTEMPTS) { await prisma.contentJob.updateMany({ where: { id: job.id, status: 'running' }, data: { status: 'failed', openKey: null, lockedUntil: null, error: msg } }); return 'failed'; }
  await prisma.contentJob.updateMany({ where: { id: job.id, status: 'running' }, data: { status: 'queued', lockedUntil: null, runAfter: new Date(Date.now() + job.attempts * 300_000), error: msg } });
  return 'retry';
}

/** A person can put a failed job back in the queue. */
export async function retryJob(orgId: string, id: string): Promise<boolean> {
  const j = await prisma.contentJob.findFirst({ where: { id, orgId, status: 'failed' } });
  if (!j) return false;
  const open = `${orgId}:${j.type}:retry-${j.id}`.slice(0, 120);
  return (await prisma.contentJob.updateMany({ where: { id: j.id, status: 'failed' }, data: { status: 'queued', attempts: 0, runAfter: new Date(), openKey: open, error: null } })).count > 0;
}

/** A job that did part of its work and wants to run again right away (a long website audit). It does not use up an attempt. */
export const release = (id: string) => prisma.contentJob.updateMany({ where: { id, status: 'running' }, data: { status: 'queued', lockedUntil: null, runAfter: new Date(), attempts: { decrement: 1 } } });
