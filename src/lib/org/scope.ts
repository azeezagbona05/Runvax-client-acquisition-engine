import type { NextRequest } from 'next/server';
import { ORG_COOKIE, ORG_HEADER, resolveOrgContext } from './context';

/**
 * Who owns a row, for the tables that are moving from "belongs to a user" to "belongs to an organization" (phase 2).
 *
 *  - `create`: always written on new rows (dual-write): the creator stays in userId, and the active organization goes in orgId.
 *  - `where`: what a read filters on.
 *      ORG_SCOPED_READS unset  -> { userId }, exactly how the app behaved before (the safe default while data is being backfilled).
 *      ORG_SCOPED_READS=1      -> the active organization's rows. A personal organization also keeps rows that have no orgId yet and
 *                                 belong to that user, so nothing disappears mid-backfill. A business organization never sees them.
 * The organization is resolved on the server from the signed-in user's memberships; a browser-supplied id is never trusted.
 * If the organization service can't answer (for example the org tables are missing) the scope falls back to { userId } and orgId null,
 * so the core product keeps working.
 */
export interface OwnerScope {
  orgId: string | null;
  where: Record<string, unknown>;
  create: { userId: string; orgId: string | null };
  /** The caller's role in that organization (null when org reads are off or the org can't be resolved). */
  role: string | null;
  /**
   * What a read of OutreachLead rows (and things reached through a lead) filters on: `where`, narrowed for agents and viewers to
   * contacts nobody owns plus their own (contacts assigned exclusively to someone else stay hidden). Owner, admin and manager see all.
   */
  leadWhere: Record<string, unknown>;
  /** Whether rows that can only be attributed to the account (no organization column, no parent record) belong in this view: yes, except in a business organization. */
  includesAccountRows: boolean;
  /**
   * What the AI Agents area (agents and their knowledge) filters on, whether or not ORG_SCOPED_READS is set: only the selected workspace's rows.
   * A personal workspace never shows an organization's agents, and an organization never shows personal ones.
   */
  agentWhere: Record<string, unknown>;
  /** The caller's role for that area: always enforced in a business organization. */
  agentRole: string | null;
  /** A viewer of a business organization sees its agents but cannot change them. */
  agentReadOnly: boolean;
}

const seesEveryContact = (role: string | null) => role === 'owner' || role === 'admin' || role === 'manager';

/** The scope limited to the selected workspace, for the AI Agents area (knowledge sources follow the same rule as agents). */
export const workspaceScope = (s: OwnerScope): OwnerScope => ({ ...s, where: s.agentWhere, role: s.agentRole });

/** SearchHistory.orgId: a business organization's own id, or '' for the personal workspace (the column is part of a unique key, so never NULL). */
export const historyKey = (s: Pick<OwnerScope, 'orgId' | 'includesAccountRows'>) => (s.includesAccountRows ? '' : (s.orgId ?? ''));

/** Prospect filter for work that runs without a selected business (the personal daily brief): everything until reads are scoped, then only personal rows. */
export async function personalWhere(userId: string): Promise<Record<string, unknown>> {
  if (!orgScopedReads()) return { userId };
  const id = await personalOrgIdOf(userId);
  return id ? { OR: [{ orgId: id }, { orgId: null, userId }] } : { userId, orgId: null };
}

/** Viewers can read but never change anything. */
export const readOnly = (s: Pick<OwnerScope, 'role'>) => s.role === 'viewer';

export const orgScopedReads = () => process.env.ORG_SCOPED_READS === '1';

export function buildScope(userId: string, org: { orgId: string; orgKind: string; role?: string; foreign?: boolean } | null, scoped = orgScopedReads()): OwnerScope {
  const orgId = org?.orgId ?? null;
  const create = { userId, orgId };
  const business = !!org && org.orgKind !== 'personal';
  // Rows with no organization yet were made before organizations existed: they belong to their creator's own personal workspace.
  const agentWhere = !org ? { userId, orgId: null } : business || org.foreign ? { orgId: org.orgId } : { OR: [{ orgId: org.orgId }, { orgId: null, userId }] };
  const agentRole = business ? (org.role ?? 'viewer') : scoped ? (org?.role ?? null) : null;
  const agent = { agentWhere, agentRole, agentReadOnly: agentRole === 'viewer' };
  if (!scoped || !org) return { orgId, where: { userId }, create, role: null, leadWhere: { userId }, includesAccountRows: true, ...agent };
  const legacy = org.orgKind === 'personal' ? [{ orgId: null, userId }] : [];
  const where = { OR: [{ orgId: org.orgId }, ...legacy] };
  const role = org.role ?? null;
  const leadWhere = seesEveryContact(role) ? where : { AND: [where, { OR: [{ assignment: { is: null } }, { assignment: { is: { assigneeId: userId } } }] }] };
  return { orgId, where, create, role, leadWhere, includesAccountRows: org.orgKind === 'personal', ...agent };
}

export async function ownerScope(req: NextRequest | null, userId: string): Promise<OwnerScope> {
  try {
    const requested = req ? (req.headers.get(ORG_HEADER) ?? req.cookies.get(ORG_COOKIE)?.value ?? null) : null;
    const ctx = await resolveOrgContext(userId, requested);
    return buildScope(userId, ctx ? { orgId: ctx.orgId, orgKind: ctx.orgKind, role: ctx.role, foreign: ctx.foreign } : null);
  } catch (e) {
    console.error('[org] scope unavailable, using account scope:', e instanceof Error ? e.message.slice(0, 120) : 'error');
    return buildScope(userId, null);
  }
}

/** The organization new rows belong to when there is no request (cron, webhooks): the user's personal organization, or null. */
export async function personalOrgIdOf(userId: string): Promise<string | null> {
  try {
    const { prisma } = await import('@/lib/prisma');
    const o = await prisma.organization.findUnique({ where: { legacyOwnerUserId: userId }, select: { id: true } });
    return o?.id ?? null;
  } catch { return null; }
}
