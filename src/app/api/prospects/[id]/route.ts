import { recordAuditSafe, reqMeta } from '@/lib/audit/service';
import { NextRequest, NextResponse } from 'next/server';
import { getAppToken as getToken } from '@/lib/session';
import { prisma } from '@/lib/prisma';
import { ownerScope } from '@/lib/org/scope';
import { findVisibleProspect, mayDeleteProspect, prospectsReadOnly } from '@/lib/org/prospects';
import { auditOrg } from '@/lib/org/audit';
import { Prisma } from '@prisma/client';
import { FollowUpStep } from '@/types';

export const dynamic = 'force-dynamic';

type Params = { params: { id: string } };

export async function PATCH(req: NextRequest, { params }: Params) {
  const token = await getToken({ req });
  const userId = (token?.id ?? token?.sub) as string | undefined;
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const scope = await ownerScope(req, userId);
  if (prospectsReadOnly(scope)) return NextResponse.json({ error: 'Your role is read-only.' }, { status: 403 });

  const body = await req.json() as {
    stage?: string;
    notes?: string;
    reminderDate?: string | null;
    reminderNote?: string | null;
    outreachSentAt?: string | null;
    followUpSequence?: FollowUpStep[] | null;
  };

  const prospect = await findVisibleProspect(params.id, scope);
  if (!prospect) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }

  const updated = await prisma.prospect.update({
    where: { id: params.id },
    data: {
      ...(body.stage !== undefined && { stage: body.stage }),
      ...(body.notes !== undefined && { notes: body.notes }),
      ...(body.reminderDate !== undefined && { reminderDate: body.reminderDate }),
      ...(body.reminderNote !== undefined && { reminderNote: body.reminderNote }),
      ...(body.outreachSentAt !== undefined && {
        outreachSentAt: body.outreachSentAt ? new Date(body.outreachSentAt) : null,
      }),
      ...(body.followUpSequence !== undefined && {
        followUpSequence: body.followUpSequence === null || body.followUpSequence?.length === 0
          ? Prisma.JsonNull
          : (body.followUpSequence as unknown as Prisma.InputJsonValue),
      }),
    },
  });

  // Fire-and-forget: record outcome in the moat database when a deal is won
  if (body.stage === 'won' && prospect.stage !== 'won') {
    const bizData = prospect.businessData as Record<string, unknown>;
    const placeId = (bizData?.id as string | undefined) ?? prospect.businessId;
    const dealValue = (bizData?.estimatedPriceMin as number | undefined) ?? 0;
    void prisma.cachedBusiness.updateMany({
      where: { placeId },
      data: {
        timesConverted: { increment: 1 },
        totalDealValue: { increment: dealValue },
      },
    }).catch(() => { /* not critical */ });
  }

  // Fire-and-forget: record first contact in moat database
  if (body.stage === 'contacted' && prospect.stage === 'found') {
    const bizData = prospect.businessData as Record<string, unknown>;
    const placeId = (bizData?.id as string | undefined) ?? prospect.businessId;
    void prisma.cachedBusiness.updateMany({
      where: { placeId },
      data: { timesContacted: { increment: 1 } },
    }).catch(() => { /* not critical */ });
  }

  if (prospect.orgId) await recordAuditSafe(prisma, { orgId: prospect.orgId, actorType: 'user', actorId: userId, action: 'prospect.updated', targetType: 'prospect', targetId: updated.id, targetName: prospect.businessName, before: body.stage !== undefined ? { stage: prospect.stage } : undefined, after: body.stage !== undefined ? { stage: updated.stage } : undefined, meta: { fields: Object.keys(body) }, ...reqMeta(req) });
  return NextResponse.json({ ok: true, id: updated.id });
}

export async function DELETE(req: NextRequest, { params }: Params) {
  const token = await getToken({ req });
  const userId = (token?.id ?? token?.sub) as string | undefined;
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const scope = await ownerScope(req, userId);
  if (prospectsReadOnly(scope)) return NextResponse.json({ error: 'Your role is read-only.' }, { status: 403 });

  const prospect = await findVisibleProspect(params.id, scope);
  if (!prospect) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }
  if (!mayDeleteProspect(scope, prospect, userId)) return NextResponse.json({ error: 'Only an owner, admin or manager can delete saved prospects.' }, { status: 403 });

  // Soft delete: only this organization's record is tombstoned (never other organizations' records or the shared business identity).
  await prisma.prospect.update({ where: { id: params.id }, data: { deletedAt: new Date(), deletedById: userId } });
  if (prospect.orgId) await auditOrg(prisma, { orgId: prospect.orgId, actorType: 'user', actorId: userId, action: 'prospect.deleted', targetType: 'prospect', targetId: prospect.id, meta: { businessId: prospect.businessId } });
  return NextResponse.json({ ok: true });
}
