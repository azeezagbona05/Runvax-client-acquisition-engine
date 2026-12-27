/**
 * The one place that answers "may this account do that?". With the switch off, or for an account that never subscribed, nothing here
 * limits anything except creating extra organizations (see orgs.ts).
 */
import type { Prisma } from '@prisma/client';
import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { businessBillingOn, lapsed, LIMIT_LABELS, statusOf, type Limits } from './rules';

type Tx = Prisma.TransactionClient;
export type LimitKey = 'teamSeats' | 'agents' | 'websites';

/** Serialises everything that counts against one account's limits, so two requests cannot both take the last slot. */
export async function lockAccount(tx: Tx, accountId: string) {
  await tx.$queryRaw`SELECT id FROM BusinessAccount WHERE id = ${accountId} FOR UPDATE`;
}

export async function usage(db: Tx | typeof prisma, accountId: string) {
  const orgs = await db.organization.findMany({ where: { businessAccountId: accountId, status: { not: 'closed' } }, select: { id: true } });
  const ids = orgs.map((o) => o.id);
  const [members, invites, agents, websites] = await Promise.all([
    db.membership.findMany({ where: { orgId: { in: ids }, status: 'active' }, select: { userId: true }, distinct: ['userId'] }),
    db.invitation.findMany({ where: { orgId: { in: ids }, status: 'pending', expiresAt: { gt: new Date() } }, select: { email: true }, distinct: ['email'] }),
    db.customAgent.count({ where: { orgId: { in: ids } } }),
    db.knowledgeSource.count({ where: { orgId: { in: ids }, kind: 'website' } }),
  ]);
  return { organizations: ids.length, teamSeats: members.length + invites.length, agents, websites };
}

/** A sentence to show when one more of `key` would exceed the plan of the account that owns this organization; otherwise null. */
export async function limitReached(orgId: string | null | undefined, key: LimitKey, db: Tx | typeof prisma = prisma): Promise<string | null> {
  if (!businessBillingOn() || !orgId) return null;
  const org = await db.organization.findUnique({ where: { id: orgId }, select: { businessAccountId: true } });
  if (!org?.businessAccountId) return null;
  const sub = await db.businessSubscription.findUnique({ where: { accountId: org.businessAccountId } });
  const max = (sub?.limits as unknown as Limits | undefined)?.[key];
  if (max == null) return null;
  const used = (await usage(db, org.businessAccountId))[key];
  return used < max ? null : `Your plan allows ${max} ${LIMIT_LABELS[key]}. Upgrade in Settings → Billing & Plans to add more.`;
}

/** Is this organization read-only because of billing? The personal workspace never is: it falls back to the ordinary free account. */
export async function orgRestriction(orgId: string): Promise<string | null> {
  if (!businessBillingOn()) return null;
  const org = await prisma.organization.findUnique({ where: { id: orgId }, select: { businessAccountId: true, planRestricted: true, legacyOwnerUserId: true } });
  if (!org || org.legacyOwnerUserId) return null;
  if (org.planRestricted) return 'This organisation is read-only because your plan covers fewer organisations. Nothing has been deleted.';
  if (!org.businessAccountId) return null;
  const sub = await prisma.businessSubscription.findUnique({ where: { accountId: org.businessAccountId } });
  return sub && lapsed(statusOf(sub)) ? 'This organisation is read-only until the subscription is renewed. Nothing has been deleted.' : null;
}

/** Route helper: blocks changes (not reading, and not removing things) in a restricted organization. */
export async function restrictedWrite(method: string, orgId: string | null | undefined): Promise<NextResponse | null> {
  if (!orgId || !['POST', 'PUT', 'PATCH'].includes(method)) return null;
  const why = await orgRestriction(orgId);
  return why ? NextResponse.json({ error: why, code: 'ORG_RESTRICTED' }, { status: 402 }) : null;
}

const RANK: Record<string, number> = { free: 0, pro: 1, agency: 2 };
/** The feature level for a request: the person's own plan, or the one their ACTIVE organization's account pays for, whichever is higher. */
export async function planForOrg(userPlan: string, userId: string, requestedOrgId: string | null): Promise<string> {
  if (!businessBillingOn() || !requestedOrgId) return userPlan;
  const m = await prisma.membership.findFirst({ where: { userId, orgId: requestedOrgId, status: 'active', org: { status: 'active', planRestricted: false } }, select: { org: { select: { businessAccountId: true } } } });
  if (!m?.org.businessAccountId) return userPlan;
  const sub = await prisma.businessSubscription.findUnique({ where: { accountId: m.org.businessAccountId }, include: { plan: { select: { appPlan: true } } } });
  const st = statusOf(sub);
  if (!sub || st === 'pending' || lapsed(st)) return userPlan;
  return (RANK[sub.plan.appPlan] ?? 0) > (RANK[userPlan] ?? 0) ? sub.plan.appPlan : userPlan;
}
