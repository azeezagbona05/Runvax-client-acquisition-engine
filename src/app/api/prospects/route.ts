import { NextRequest, NextResponse } from 'next/server';
import { getToken } from 'next-auth/jwt';
import { prisma } from '@/lib/prisma';
import { getPlanConfig } from '@/lib/plans';
import { requireVerifiedUser } from '@/lib/requireUser';
import { ownerScope } from '@/lib/org/scope';
import { findExistingProspect, prospectsReadOnly } from '@/lib/org/prospects';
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
  // The database still allows one row per (person, business) until the contract step, so the same person cannot hold it in two organizations at once.
  if (await prisma.prospect.findUnique({ where: { userId_businessId: { userId, businessId: business.id } }, select: { id: true } })) {
    return NextResponse.json({ error: 'You already saved this business in another organization. Remove it there first.', code: 'PROSPECT_IN_OTHER_ORG' }, { status: 409 });
  }
  const prospect = await prisma.prospect.upsert({
    where: { userId_businessId: { userId, businessId: business.id } },
    create: {
      userId,
      orgId: scope.orgId,
      businessId: business.id,
      businessName: business.name,
      businessData: business as object,
      score,
      estimatedPriceMin: price.min,
      estimatedPriceMax: price.max,
    },
    update: {
      businessData: business as object,
      businessName: business.name,
    },
    include: { conversations: { orderBy: { createdAt: 'asc' } } },
  });

  return NextResponse.json(toSavedProspect(prospect), { status: 201 });
}
