import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { requireVerifiedUser } from '@/lib/requireUser';
import { ensurePersonalOrg } from './personal';
import { atLeast, isRole, type Role } from './roles';

export const ORG_COOKIE = 'rvx_org';
export const ORG_HEADER = 'x-org-id';

export interface OrgContext { userId: string; orgId: string; role: Role; orgKind: string }

/**
 * Which organization is this request acting in? The client may SAY which one (header or cookie) but is never believed:
 * the id is only used if the signed-in user holds an active membership in an active org. Otherwise we fall back to the user's
 * personal org (created on demand), so an unknown, foreign or stale id can never widen access.
 */
export async function resolveOrgContext(userId: string, requestedOrgId?: string | null): Promise<OrgContext | null> {
  const mine = await prisma.membership.findMany({
    where: { userId, status: 'active', org: { status: 'active' } },
    select: { orgId: true, role: true, org: { select: { kind: true, legacyOwnerUserId: true } } },
    orderBy: { joinedAt: 'asc' },
  });
  const pick = (m: (typeof mine)[number] | undefined): OrgContext | null => (m && isRole(m.role) ? { userId, orgId: m.orgId, role: m.role, orgKind: m.org.kind } : null);

  if (requestedOrgId) {
    const hit = pick(mine.find((m) => m.orgId === requestedOrgId));
    if (hit) return hit;
  }
  const personal = pick(mine.find((m) => m.org.legacyOwnerUserId === userId)) ?? pick(mine[0]);
  if (personal) return personal;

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
  return { ok: true, ctx };
}
