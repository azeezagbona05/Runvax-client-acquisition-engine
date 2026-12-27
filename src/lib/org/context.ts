import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { requireVerifiedUser } from '@/lib/requireUser';
import { ensurePersonalOrg } from './personal';
import { claimLegacyInvitations, syncLegacyForUser } from './legacyTeam';
import { atLeast, isRole, type Role } from './roles';
import { restrictedWrite } from '@/lib/business/entitlements';

export const ORG_COOKIE = 'rvx_org';
export const ORG_HEADER = 'x-org-id';

export interface OrgContext { userId: string; orgId: string; role: Role; orgKind: string; /** A personal organization that belongs to someone else (joined as a teammate). */ foreign?: boolean }

/**
 * Which organization is this request acting in? The client may SAY which one (header or cookie) but is never believed:
 * the id is only used if the signed-in user holds an active membership in an active org. Otherwise we fall back to the user's
 * personal org (created on demand), so an unknown, foreign or stale id can never widen access.
 */
// A user's old team-CRM rows are folded into memberships at most once a minute per process (and always before a personal org is created).
const synced = new Map<string, number>();
async function syncLegacy(userId: string, force = false) {
  const at = synced.get(userId) ?? 0;
  if (!force && Date.now() - at < 60_000) return;
  synced.set(userId, Date.now());
  if (synced.size > 5000) synced.clear();
  await syncLegacyForUser(userId);
  await claimLegacyInvitations(userId).catch(() => 0);
}

export async function resolveOrgContext(userId: string, requestedOrgId?: string | null): Promise<OrgContext | null> {
  await syncLegacy(userId);
  const mine = await prisma.membership.findMany({
    where: { userId, status: 'active', org: { status: 'active' } },
    select: { orgId: true, role: true, org: { select: { kind: true, legacyOwnerUserId: true } } },
    orderBy: { joinedAt: 'asc' },
  });
  const pick = (m: (typeof mine)[number] | undefined): OrgContext | null => (m && isRole(m.role) ? { userId, orgId: m.orgId, role: m.role, orgKind: m.org.kind, ...(m.org.kind === 'personal' && m.org.legacyOwnerUserId !== userId ? { foreign: true } : {}) } : null);

  if (requestedOrgId) {
    const hit = pick(mine.find((m) => m.orgId === requestedOrgId));
    if (hit) return hit;
  }
  const personal = pick(mine.find((m) => m.org.legacyOwnerUserId === userId)) ?? pick(mine[0]);
  if (personal) return personal;

  // No membership at all: make sure no pending team rows were missed, then create the personal organization.
  await syncLegacy(userId, true);
  const again = await prisma.membership.findFirst({ where: { userId, status: 'active', org: { status: 'active' } }, select: { orgId: true, role: true, org: { select: { kind: true } } } });
  if (again && isRole(again.role)) return { userId, orgId: again.orgId, role: again.role, orgKind: again.org.kind };
  const made = await ensurePersonalOrg(userId);
  return made ? { userId, orgId: made.orgId, role: 'owner', orgKind: 'personal' } : null;
}

/** Route guard: signed-in + verified, resolves the active org, and (optionally) requires a minimum role. */
export async function requireOrg(req: NextRequest, opts: { minRole?: Role } = {}): Promise<{ ok: true; ctx: OrgContext } | { ok: false; response: NextResponse }> {
  const auth = await requireVerifiedUser(req);
  if (!auth.ok) return auth;
  const requested = req.headers.get(ORG_HEADER) ?? req.cookies.get(ORG_COOKIE)?.value ?? null;
  const ctx = await resolveOrgContext(auth.userId, requested);
  if (!ctx) return { ok: false, response: NextResponse.json({ error: 'No organization available' }, { status: 403 }) };
  if (opts.minRole && !atLeast(ctx.role, opts.minRole)) return { ok: false, response: NextResponse.json({ error: 'Insufficient role', code: 'FORBIDDEN_ROLE' }, { status: 403 }) };
  const blocked = await restrictedWrite(req.method, ctx.orgId);
  if (blocked) return { ok: false, response: blocked };
  return { ok: true, ctx };
}
