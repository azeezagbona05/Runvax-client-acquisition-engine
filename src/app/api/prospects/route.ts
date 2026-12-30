import { recordAuditSafe, reqMeta } from '@/lib/audit/service';
import { NextRequest, NextResponse } from 'next/server';
import { crmFromProspects } from '@/lib/crm/core/feeds';
import { getAppToken as getToken } from '@/lib/session';
import { prisma } from '@/lib/prisma';
import { getPlanConfig } from '@/lib/plans';
import { requireVerifiedUser } from '@/lib/requireUser';
import { ownerScope } from '@/lib/org/scope';
import { auditOrg } from '@/lib/org/audit';
import { findExistingProspect, findTombstone, prospectsReadOnly } from '@/lib/org/prospects';
import type { Business, ConversationEntry, FollowUpStep, ProspectStage, SavedProspect } from '@/types';

export const dynamic = 'force-dynamic';

type ProspectWithConversations = {
  id: string;
  businessData: unknown;
  stage: string;
  savedAt: Date;
  notes: string | null;
  reminderDate: string | null;
  reminderNote: string | null;
  estimatedPriceMin: number | null;
  estimatedPriceMax: number | null;
  score: number | null;
  outreachSentAt: Date | null;
  followUpSequence: unknown;
  source: string | null;
  conversations: { content: string }[];
};

function toSavedProspect(p: ProspectWithConversations): SavedProspect & { _dbId: string } {
  return {
    _dbId: p.id,
    business: p.businessData as Business,
    stage: p.stage as ProspectStage,
    savedAt: p.savedAt.toISOString(),
    notes: p.notes ?? '',
    reminderDate: p.reminderDate ?? undefined,
    reminderNote: p.reminderNote ?? undefined,
    estimatedPrice: p.estimatedPriceMin != null && p.estimatedPriceMax != null
      ? { min: p.estimatedPriceMin, max: p.estimatedPriceMax }
      : undefined,
    score: p.score ?? 0,
    outreachSentAt: p.outreachSentAt?.toISOString(),
    followUpSequence: Array.isArray(p.followUpSequence) ? (p.followUpSequence as FollowUpStep[]) : undefined,
    source: (p.source as 'manual' | 'auto-prospect' | null) ?? undefined,
    conversations: p.conversations.map((c) => {
      try { return JSON.parse(c.content) as ConversationEntry; } catch { return null; }
    }).filter(Boolean) as ConversationEntry[],
  };
}

export async function GET(req: NextRequest) {
  const token = await getToken({ req });
  const userId = (token?.id ?? token?.sub) as string | undefined;
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const scope = await ownerScope(req, userId);
  const prospects = await prisma.prospect.findMany({
    where: scope.where,
    include: { conversations: { orderBy: { createdAt: 'asc' } } },
    orderBy: { savedAt: 'desc' },
  });

  return NextResponse.json(prospects.map(toSavedProspect));
}

export async function POST(req: NextRequest) {
  // Saving a prospect to the pipeline needs a verified email, like opening one.
  const verified = await requireVerifiedUser(req);
  if (!verified.ok) return verified.response;

  const token = await getToken({ req });
  const userId = (token?.id ?? token?.sub) as string | undefined;
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const scope = await ownerScope(req, userId);
  if (prospectsReadOnly(scope)) return NextResponse.json({ error: 'Your role is read-only.' }, { status: 403 });
  const { business } = await req.json() as { business: Business };
  if (!business?.id) return NextResponse.json({ error: 'Missing business' }, { status: 400 });

  const userPlan = (token?.plan as string) ?? 'free';
  const planConfig = await getPlanConfig(userPlan);

  if (planConfig.maxProspects !== Infinity) {
    const count = await prisma.prospect.count({ where: { userId } });
    if (count >= planConfig.maxProspects) {
      return NextResponse.json({
        error: `Free plan limit: max ${planConfig.maxProspects} saved prospects`,
        code: 'PROSPECT_LIMIT',
        plan: userPlan,
        limit: planConfig.maxProspects,
      }, { status: 402 });
    }
  }

  const { scoreProspect, estimatePrice } = await import('@/lib/scoring');
  const score = scoreProspect(business);
  const price = estimatePrice(business.category, business.categoryTypes);

  // One saved record per business per organization: a teammate saving a business that is already saved gets the shared record
  // (and refreshes its data) instead of a duplicate. With organization reads off this finds only the caller's own, as before.
  const existing = await findExistingProspect(business.id, scope);
  if (existing) {
    const refreshed = await prisma.prospect.update({ where: { id: existing.id }, data: { businessData: business as object, businessName: business.name, ...(existing.orgId ? {} : scope.orgId ? { orgId: scope.orgId } : {}) }, include: { conversations: { orderBy: { createdAt: 'asc' } } } });
    return NextResponse.json(toSavedProspect(refreshed), { status: 200 });
  }
  // A tombstone (soft-deleted record) for this business in THIS organization is restored rather than duplicated.
  const include = { conversations: { orderBy: { createdAt: 'asc' as const } } };
  const tomb = scope.orgId ? await findTombstone(business.id, scope.orgId) : null;
  if (tomb) {
    const restored = await prisma.prospect.update({
      where: { id: tomb.id },
      data: { deletedAt: null, deletedById: null, businessData: business as object, businessName: business.name, userId },
      include,
    });
    await auditOrg(prisma, { orgId: scope.orgId!, actorType: 'user', actorId: userId, action: 'prospect.restored', targetType: 'prospect', targetId: tomb.id, meta: { businessId: business.id } });
    return NextResponse.json(toSavedProspect(restored), { status: 201 });
  }
  let prospect;
  try {
    prospect = await prisma.prospect.create({
      data: {
        userId,
        orgId: scope.orgId,
        businessId: business.id,
        businessName: business.name,
        businessData: business as object,
        score,
        estimatedPriceMin: price.min,
        estimatedPriceMax: price.max,
      },
      include,
    });
  } catch (e) {
    // Lost a race with a teammate saving the same business: uniqueness is (organization, business). Says nothing about any other organization.
    if ((e as { code?: string })?.code === 'P2002') return NextResponse.json({ error: 'This business is already saved in your organization.', code: 'PROSPECT_EXISTS' }, { status: 409 });
    throw e;
  }

  await crmFromProspects(scope.orgId, userId, [business]);
  if (scope.orgId) await recordAuditSafe(prisma, { orgId: scope.orgId, actorType: 'user', actorId: userId, action: 'prospect.saved', targetType: 'prospect', targetId: prospect.id, targetName: business.name, ...reqMeta(req) });
  return NextResponse.json(toSavedProspect(prospect), { status: 201 });
}
