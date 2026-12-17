import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { isAdminSession } from '@/lib/adminSessionShared';
import { prisma } from '@/lib/prisma';
import { backfillPersonalOrgs, JOB } from '@/lib/org/backfill';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/** Admin: progress of the personal-organization backfill. */
export async function GET() {
  const session = await getServerSession(authOptions);
  if (!isAdminSession(session)) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  const [checkpoint, users, orgs] = await Promise.all([
    prisma.backfillCheckpoint.findUnique({ where: { job: JOB } }),
    prisma.user.count(), prisma.organization.count({ where: { kind: 'personal' } }),
  ]);
  return NextResponse.json({ users, personalOrgs: orgs, checkpoint: checkpoint ? { ...checkpoint, processed: Number(checkpoint.processed), failed: Number(checkpoint.failed) } : null });
}

/** Admin: run (part of) the backfill. DRY RUN unless the body says { "dryRun": false }. Resumable; call again until `done` is true. */
export async function POST(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!isAdminSession(session)) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  const b = (await req.json().catch(() => ({}))) as { dryRun?: boolean; batchSize?: number; maxBatches?: number; restart?: boolean };
  const result = await backfillPersonalOrgs({ dryRun: b.dryRun !== false, batchSize: b.batchSize, maxBatches: b.maxBatches ?? 5, restart: b.restart === true });
  if (!result.dryRun) await prisma.adminAuditLog.create({ data: { actorEmail: session.user.email, action: 'org_backfill_run', title: `Personal-org backfill: ${result.created} created, ${result.existing} existing, ${result.failed} failed${result.done ? ' (done)' : ''}` } });
  return NextResponse.json(result);
}
