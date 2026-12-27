import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { auditOrg } from '@/lib/org/audit';
import { freeSlug } from '@/lib/org/slug';
import { ensureBusinessAccount } from './accounts';
import { lockAccount } from './entitlements';
import { lapsed, statusOf, type Limits } from './rules';

export type OrgResult =
  | { ok: true; organization: { id: string; name: string; slug: string; kind: string } }
  | { ok: false; code: 'NO_SUBSCRIPTION' | 'ORG_LIMIT' | 'NOT_FOUND' | 'PROTECTED'; message: string; used?: number; limit?: number; plan?: string };

async function slotError(tx: Prisma.TransactionClient, accountId: string): Promise<Extract<OrgResult, { ok: false }> | null> {
  const sub = await tx.businessSubscription.findUnique({ where: { accountId }, include: { plan: { select: { name: true } } } });
  const st = statusOf(sub);
  if (!sub || st === 'pending' || lapsed(st)) return { ok: false, code: 'NO_SUBSCRIPTION', message: 'An active plan is needed to add an organisation. Choose a plan in Billing & Plans.' };
  const limit = (sub.limits as unknown as Limits).organizations;
  const used = await tx.organization.count({ where: { businessAccountId: accountId, status: { not: 'closed' } } });
  return used < limit ? null : { ok: false, code: 'ORG_LIMIT', used, limit, plan: sub.plan.name, message: `Your ${sub.plan.name} plan includes ${limit} organisation${limit === 1 ? '' : 's'} and you are using ${used}. Upgrade to add another.` };
}

/** Creates an organization inside the caller's OWN account, counting and writing under one lock. Never charges. */
export async function createAccountOrg(userId: string, name: string): Promise<OrgResult> {
  const accountId = await ensureBusinessAccount(userId);
  for (let i = 0; ; i++) {
    try {
      return await prisma.$transaction(async (tx): Promise<OrgResult> => {
        await lockAccount(tx, accountId);
        const no = await slotError(tx, accountId);
        if (no) return no;
        const o = await tx.organization.create({ data: { name, slug: await freeSlug(tx, name), kind: 'business', createdById: userId, businessAccountId: accountId }, select: { id: true, name: true, slug: true, kind: true } });
        await tx.membership.create({ data: { orgId: o.id, userId, role: 'owner' } });
        await tx.organizationSettings.create({ data: { orgId: o.id, businessName: name } });
        await tx.billingEvent.create({ data: { accountId, action: 'organization.created', actorType: 'user', actorId: userId, data: { orgId: o.id, name } } });
        await auditOrg(tx, { orgId: o.id, actorType: 'user', actorId: userId, action: 'org.created' });
        return { ok: true, organization: o };
      }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted });
    } catch (e) { if (i >= 2 || (e as { code?: string }).code !== 'P2002') throw e; }
  }
}

/** Rename, set a logo link, close or reopen an organization of this account. Closing keeps every record. */
export async function updateAccountOrg(accountId: string, actorId: string, orgId: string, change: { name?: string; logoUrl?: string | null; status?: 'active' | 'closed' }): Promise<OrgResult> {
  return prisma.$transaction(async (tx): Promise<OrgResult> => {
    await lockAccount(tx, accountId);
    const org = await tx.organization.findFirst({ where: { id: orgId, businessAccountId: accountId }, include: { settings: { select: { branding: true } } } });
    if (!org) return { ok: false, code: 'NOT_FOUND', message: 'Organisation not found on this account.' };
    if (org.status === 'suspended') return { ok: false, code: 'PROTECTED', message: 'This organisation is suspended. Contact support.' };
    if (change.status === 'closed' && org.legacyOwnerUserId) return { ok: false, code: 'PROTECTED', message: 'Your personal workspace cannot be closed.' };
    if (change.status === 'active' && org.status === 'closed') { const no = await slotError(tx, accountId); if (no) return no; }
    const name = change.name?.trim().slice(0, 160);
    const o = await tx.organization.update({
      where: { id: orgId },
      data: { ...(name && name.length >= 2 ? { name } : {}), ...(change.status ? { status: change.status, closedAt: change.status === 'closed' ? new Date() : null, ...(change.status === 'closed' ? { planRestricted: false } : {}) } : {}) },
      select: { id: true, name: true, slug: true, kind: true },
    });
    if (change.logoUrl !== undefined) {
      const branding = { ...((org.settings?.branding as object) ?? {}), logoUrl: change.logoUrl && /^https:\/\/\S{1,480}$/.test(change.logoUrl) ? change.logoUrl : null };
      await tx.organizationSettings.upsert({ where: { orgId }, create: { orgId, branding }, update: { branding } });
    }
    if (change.status) await tx.billingEvent.create({ data: { accountId, action: change.status === 'closed' ? 'organization.closed' : 'organization.reopened', actorType: 'user', actorId, data: { orgId, name: o.name } } });
    return { ok: true, organization: o };
  });
}

/** Keeps `keepIds` usable and makes the rest of the account's organizations read-only. The personal workspace is always kept. */
export async function applyKeptOrgs(tx: Prisma.TransactionClient, accountId: string, keepIds: string[], limit: number): Promise<boolean> {
  const orgs = await tx.organization.findMany({ where: { businessAccountId: accountId, status: { not: 'closed' } }, select: { id: true, legacyOwnerUserId: true } });
  const keep = new Set(orgs.filter((o) => o.legacyOwnerUserId || keepIds.includes(o.id)).map((o) => o.id));
  if (keep.size > limit) return false;
  await tx.organization.updateMany({ where: { id: { in: orgs.filter((o) => !keep.has(o.id)).map((o) => o.id) } }, data: { planRestricted: true } });
  await tx.organization.updateMany({ where: { id: { in: Array.from(keep) } }, data: { planRestricted: false } });
  return true;
}
