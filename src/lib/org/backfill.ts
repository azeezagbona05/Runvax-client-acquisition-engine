import { prisma } from '@/lib/prisma';
import { ensurePersonalOrg } from './personal';
import { onlyJoinedTeams } from './legacyTeam';

export const JOB = 'org.personal_orgs';

export interface BackfillResult { dryRun: boolean; scanned: number; created: number; existing: number; skipped: number; failed: number; cursor: string | null; done: boolean }

/**
 * Gives every existing account a personal organization (owner membership, settings, audit row). Safe to run any number of times:
 *  - resumable: progress (the last user id) is saved in BackfillCheckpoint after every batch, so a crash loses at most one batch;
 *  - idempotent: ensurePersonalOrg does nothing for a user that already has one;
 *  - bounded: `maxBatches` limits one run, so it can be driven in small steps from an admin route or cron.
 * dryRun reports what WOULD be created and writes nothing (not even the checkpoint).
 */
export async function backfillPersonalOrgs(o: { batchSize?: number; maxBatches?: number; dryRun?: boolean; restart?: boolean } = {}): Promise<BackfillResult> {
  const size = Math.min(Math.max(o.batchSize ?? 100, 1), 500);
  const maxBatches = Math.max(o.maxBatches ?? 10, 1);
  const dryRun = !!o.dryRun;

  const cp = await prisma.backfillCheckpoint.findUnique({ where: { job: JOB } });
  let cursor: string | null = o.restart ? null : (cp?.cursor ?? null);
  const r: BackfillResult = { dryRun, scanned: 0, created: 0, existing: 0, skipped: 0, failed: 0, cursor, done: false };
  if (!dryRun) await prisma.backfillCheckpoint.upsert({ where: { job: JOB }, create: { job: JOB, status: 'running', startedAt: new Date(), cursor }, update: { status: 'running', ...(o.restart ? { cursor: null, processed: 0, failed: 0, startedAt: new Date() } : {}) } });

  for (let b = 0; b < maxBatches; b++) {
    const users = await prisma.user.findMany({ where: cursor ? { id: { gt: cursor } } : {}, orderBy: { id: 'asc' }, take: size, select: { id: true } });
    if (users.length === 0) { r.done = true; break; }
    let created = 0, existing = 0, failed = 0, skipped = 0;
    for (const u of users) {
      r.scanned++;
      try {
        // Decision D7: an account that only joined someone else's team and owns nothing gets no personal organization.
        if (await onlyJoinedTeams(u.id)) {
          if (!(await prisma.organization.findUnique({ where: { legacyOwnerUserId: u.id }, select: { id: true } }))) { skipped++; continue; }
        }
        if (dryRun) {
          const has = await prisma.organization.findUnique({ where: { legacyOwnerUserId: u.id }, select: { id: true } });
          has ? existing++ : created++;
        } else {
          const res = await ensurePersonalOrg(u.id);
          res?.created ? created++ : existing++;
        }
      } catch (e) {
        failed++;
        console.error('[org-backfill] user failed', u.id, e instanceof Error ? e.message.slice(0, 160) : 'error');
      }
    }
    cursor = users[users.length - 1].id;
    r.created += created; r.existing += existing; r.skipped += skipped; r.failed += failed; r.cursor = cursor;
    if (!dryRun) await prisma.backfillCheckpoint.update({ where: { job: JOB }, data: { cursor, processed: { increment: users.length }, failed: { increment: failed } } });
    if (users.length < size) { r.done = true; break; }
  }
  if (!dryRun) await prisma.backfillCheckpoint.update({ where: { job: JOB }, data: { status: r.done ? (r.failed ? 'failed' : 'done') : 'idle' } });
  return r;
}
