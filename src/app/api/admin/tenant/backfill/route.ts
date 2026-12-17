import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { isAdminSession } from '@/lib/adminSessionShared';
import { prisma } from '@/lib/prisma';
import { backfillPersonalOrgs, JOB } from '@/lib/org/backfill';
import { migrateLegacyTeam } from '@/lib/org/legacyTeam';
import { backfillOwnership, isOwnedTable, ownershipReport } from '@/lib/org/ownership';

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
  const ownership = await ownershipReport().catch(() => null); // null until migration 26 is applied
  return NextResponse.json({ users, personalOrgs: orgs, ownership, checkpoint: checkpoint ? { ...checkpoint, processed: Number(checkpoint.processed), failed: Number(checkpoint.failed) } : null });
}

/**
 * Admin: run (part of) a backfill. DRY RUN unless the body says { "dryRun": false }. Resumable; call again until `done` is true.
 * Body `legacyTeam: true` moves the team CRM's members and pending invitations into organizations (CrmMember is never changed).
 * Body `table` (OutreachCampaign | CampaignTemplate | CustomAgent | OutreachLead | LeadAssignment | CrmTask | CrmNote | Prospect) backfills row ownership instead of personal orgs.
 * Order: personal orgs first, then legacy team, campaigns/templates/agents, then leads, then LeadAssignment/CrmTask/CrmNote.
 */
export async function POST(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!isAdminSession(session)) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  const b = (await req.json().catch(() => ({}))) as { dryRun?: boolean; batchSize?: number; maxBatches?: number; restart?: boolean; table?: string; legacyTeam?: boolean };
  if (b.legacyTeam === true) {
    const res = await migrateLegacyTeam({ dryRun: b.dryRun !== false, batchSize: b.batchSize, maxBatches: b.maxBatches ?? 5, restart: b.restart === true });
    if (!res.dryRun) await prisma.adminAuditLog.create({ data: { actorEmail: session.user.email, action: 'org_legacy_team_migration', title: `Legacy team migration: ${res.memberships} members, ${res.invitations} invitations, ${res.skipped} skipped, ${res.failed} failed${res.done ? ' (done)' : ''}` } });
    return NextResponse.json(res);
  }
  if (b.table !== undefined) {
    if (!isOwnedTable(b.table)) return NextResponse.json({ error: 'Unknown table' }, { status: 400 });
    const res = await backfillOwnership(b.table, { dryRun: b.dryRun !== false, batchSize: b.batchSize, maxBatches: b.maxBatches ?? 5, restart: b.restart === true });
    if (!res.dryRun) await prisma.adminAuditLog.create({ data: { actorEmail: session.user.email, action: 'org_ownership_backfill', title: `Ownership backfill ${res.table}: ${res.updated} updated, ${res.unmatched} unmatched${res.done ? ' (done)' : ''}` } });
    return NextResponse.json(res);
  }
  const result = await backfillPersonalOrgs({ dryRun: b.dryRun !== false, batchSize: b.batchSize, maxBatches: b.maxBatches ?? 5, restart: b.restart === true });
  if (!result.dryRun) await prisma.adminAuditLog.create({ data: { actorEmail: session.user.email, action: 'org_backfill_run', title: `Personal-org backfill: ${result.created} created, ${result.existing} existing, ${result.failed} failed${result.done ? ' (done)' : ''}` } });
  return NextResponse.json(result);
}
