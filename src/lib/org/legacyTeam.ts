import type { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { ensurePersonalOrg } from './personal';
import { auditOrg } from './audit';
import type { Role } from './roles';

/**
 * The team CRM (`CrmMember`: ownerId + email + role) becomes organization membership.
 *   active teammate   -> Membership (admin -> admin, member -> agent)         in the OWNER's personal organization
 *   pending invite    -> Invitation with tokenHash "legacy-<CrmMember.id>"     (no token was ever issued: it is claimed by VERIFIED email,
 *                        exactly the rule the team CRM always used, so an address nobody controls still grants nothing)
 * `CrmMember` is never modified or deleted: it stays the source of truth while reads are switched off, and the fallback if they are switched back.
 * Everything here is idempotent (unique keys), so a retry, a rerun or a concurrent run adds nothing twice.
 */
export const LEGACY_PREFIX = 'legacy-';
const TEN_YEARS = 10 * 365 * 86_400_000;
const roleFor = (r: string): Role => (r === 'admin' ? 'admin' : 'agent');
const isDup = (e: unknown) => (e as { code?: string })?.code === 'P2002';

export interface LegacyRow { id: string; ownerId: string; userId: string | null; email: string; role: string; status: string; invitedAt: Date; joinedAt: Date | null }

/** Applies one team row. Returns what happened. */
export async function migrateLegacyMember(m: LegacyRow): Promise<'membership' | 'invitation' | 'skipped'> {
  const owner = await ensurePersonalOrg(m.ownerId);
  if (!owner) return 'skipped'; // owner account no longer exists
  const orgId = owner.orgId;
  try {
    if (m.status === 'active' && m.userId) {
      await prisma.$transaction(async (tx) => {
        const existing = await tx.membership.findUnique({ where: { orgId_userId: { orgId, userId: m.userId! } } });
        if (existing) { await tx.invitation.updateMany({ where: { tokenHash: `${LEGACY_PREFIX}${m.id}`, status: 'pending' }, data: { status: 'accepted', pendingKey: null, acceptedByUserId: m.userId!, acceptedAt: new Date() } }); return; }
        await tx.membership.create({ data: { orgId, userId: m.userId!, role: roleFor(m.role), invitedById: m.ownerId, joinedAt: m.joinedAt ?? m.invitedAt } });
        // Accepted in legacy mode: close the matching pending invitation so it is not listed twice or claimable again.
        await tx.invitation.updateMany({ where: { tokenHash: `${LEGACY_PREFIX}${m.id}`, status: 'pending' }, data: { status: 'accepted', pendingKey: null, acceptedByUserId: m.userId!, acceptedAt: new Date() } });
        await auditOrg(tx, { orgId, actorType: 'system', action: 'member.migrated_from_team_crm', targetType: 'user', targetId: m.userId!, meta: { role: roleFor(m.role) } });
      });
      return 'membership';
    }
    if (m.status === 'invited') {
      const tokenHash = `${LEGACY_PREFIX}${m.id}`;
      await prisma.invitation.upsert({
        where: { tokenHash },
        create: { orgId, email: m.email, role: roleFor(m.role), tokenHash, pendingKey: `${orgId}:${m.email}`.slice(0, 250), invitedById: m.ownerId, expiresAt: new Date(Date.now() + TEN_YEARS), createdAt: m.invitedAt },
        update: {},
      });
      return 'invitation';
    }
  } catch (e) {
    if (isDup(e)) return 'skipped'; // lost a race or an equivalent invitation exists: nothing to add
    throw e;
  }
  return 'skipped';
}

/** Migrates every team row owned by, or naming, this user. Cheap enough to run on demand. */
/**
 * Expiry, applied everywhere an invitation could still be honoured. A pending invitation past its date becomes `expired`, and its mirror in the
 * legacy team table (an `invited` CrmMember) is removed, so rolling back to legacy mode cannot resurrect an expired invitation.
 */
export async function expireStaleInvitations(orgId?: string): Promise<number> {
  const stale = await prisma.invitation.findMany({ where: { status: 'pending', expiresAt: { lt: new Date() }, ...(orgId ? { orgId } : {}) }, select: { id: true, tokenHash: true }, take: 200 });
  for (const i of stale) {
    await prisma.invitation.updateMany({ where: { id: i.id, status: 'pending' }, data: { status: 'expired', pendingKey: null } });
    if (i.tokenHash.startsWith(LEGACY_PREFIX)) await prisma.crmMember.deleteMany({ where: { id: i.tokenHash.slice(LEGACY_PREFIX.length), status: 'invited' } }).catch(() => {});
  }
  return stale.length;
}

export async function syncLegacyForUser(userId: string): Promise<void> {
  try {
    await expireStaleInvitations().catch(() => 0);
    const u = await prisma.user.findUnique({ where: { id: userId }, select: { email: true } });
    const email = u?.email?.trim().toLowerCase();
    const rows = await prisma.crmMember.findMany({
      where: { OR: [{ userId }, { ownerId: userId }, ...(email ? [{ email }] : [])] },
      select: { id: true, ownerId: true, userId: true, email: true, role: true, status: true, invitedAt: true, joinedAt: true }, take: 200,
    });
    for (const r of rows) await migrateLegacyMember(r);
  } catch (e) {
    if ((e as { code?: string })?.code === 'P2021') return; // the team CRM table was never created: nothing to migrate
    console.error('[org] legacy team sync failed:', e instanceof Error ? e.message.slice(0, 120) : 'error');
  }
}

/**
 * A verified user claims the pending legacy invitations that name their address: they become members (role from the invitation).
 * Only `legacy-` invitations: invitations made with the new flow still need their emailed token.
 */
export async function claimLegacyInvitations(userId: string): Promise<number> {
  const u = await prisma.user.findUnique({ where: { id: userId }, select: { email: true, emailVerified: true } });
  if (!u?.email || !u.emailVerified) return 0;
  const email = u.email.trim().toLowerCase();
  const pending = await prisma.invitation.findMany({ where: { email, status: 'pending', tokenHash: { startsWith: LEGACY_PREFIX }, expiresAt: { gt: new Date() } }, take: 20 });
  let n = 0;
  for (const inv of pending) {
    await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      const claimed = await tx.invitation.updateMany({ where: { id: inv.id, status: 'pending' }, data: { status: 'accepted', pendingKey: null, acceptedByUserId: userId, acceptedAt: new Date() } });
      if (claimed.count !== 1) return;
      await tx.membership.upsert({ where: { orgId_userId: { orgId: inv.orgId, userId } }, create: { orgId: inv.orgId, userId, role: inv.role, invitedById: inv.invitedById }, update: {} });
      // Keep the legacy table consistent for the period reads are still switched off.
      await tx.crmMember.updateMany({ where: { id: inv.tokenHash.slice(LEGACY_PREFIX.length), status: 'invited' }, data: { userId, status: 'active', joinedAt: new Date() } }).catch(() => {});
      await auditOrg(tx, { orgId: inv.orgId, actorType: 'user', actorId: userId, action: 'invitation.accepted_by_verified_email', targetType: 'invitation', targetId: inv.id, meta: { role: inv.role } });
      n++;
    });
  }
  return n;
}

export interface LegacyMigrationResult { scanned: number; memberships: number; invitations: number; skipped: number; failed: number; cursor: string | null; done: boolean; dryRun: boolean }
export const LEGACY_JOB = 'org.legacy_team';

/** Batch job: the whole CrmMember table, resumable by id cursor. Dry run reports counts and writes nothing. */
export async function migrateLegacyTeam(o: { batchSize?: number; maxBatches?: number; dryRun?: boolean; restart?: boolean } = {}): Promise<LegacyMigrationResult> {
  const size = Math.min(Math.max(o.batchSize ?? 100, 1), 500); const maxBatches = Math.max(o.maxBatches ?? 10, 1); const dryRun = !!o.dryRun;
  const cp = await prisma.backfillCheckpoint.findUnique({ where: { job: LEGACY_JOB } });
  let cursor: string | null = o.restart ? null : (cp?.cursor ?? null);
  const r: LegacyMigrationResult = { scanned: 0, memberships: 0, invitations: 0, skipped: 0, failed: 0, cursor, done: false, dryRun };
  if (!dryRun) await prisma.backfillCheckpoint.upsert({ where: { job: LEGACY_JOB }, create: { job: LEGACY_JOB, status: 'running', startedAt: new Date(), cursor }, update: { status: 'running', ...(o.restart ? { cursor: null, processed: 0, failed: 0 } : {}) } });
  for (let b = 0; b < maxBatches; b++) {
    const rows = await prisma.crmMember.findMany({ where: cursor ? { id: { gt: cursor } } : {}, orderBy: { id: 'asc' }, take: size });
    if (!rows.length) { r.done = true; break; }
    for (const m of rows) {
      r.scanned++;
      if (dryRun) { m.status === 'active' && m.userId ? r.memberships++ : m.status === 'invited' ? r.invitations++ : r.skipped++; continue; }
      try { const k = await migrateLegacyMember(m); k === 'membership' ? r.memberships++ : k === 'invitation' ? r.invitations++ : r.skipped++; }
      catch (e) { r.failed++; console.error('[org] legacy member failed', m.id, e instanceof Error ? e.message.slice(0, 120) : 'error'); }
    }
    cursor = rows[rows.length - 1].id; r.cursor = cursor;
    if (!dryRun) await prisma.backfillCheckpoint.update({ where: { job: LEGACY_JOB }, data: { cursor, processed: { increment: rows.length } } });
    if (rows.length < size) { r.done = true; break; }
  }
  if (!dryRun) await prisma.backfillCheckpoint.update({ where: { job: LEGACY_JOB }, data: { status: r.done ? (r.failed ? 'failed' : 'done') : 'idle' } });
  return r;
}

/** D7: an account that only joined another organization's team (and owns nothing of its own) does not get a personal organization. */
export async function onlyJoinedTeams(userId: string): Promise<boolean> {
  const [joined, campaigns, agents, templates, prospects, connections] = await Promise.all([
    prisma.crmMember.count({ where: { userId, status: 'active' } }).catch(() => 0),
    prisma.outreachCampaign.count({ where: { userId } }), prisma.customAgent.count({ where: { userId } }), prisma.campaignTemplate.count({ where: { userId } }),
    prisma.prospect.count({ where: { userId } }), prisma.integrationConnection.count({ where: { userId } }),
  ]);
  return joined > 0 && campaigns + agents + templates + prospects + connections === 0;
}
