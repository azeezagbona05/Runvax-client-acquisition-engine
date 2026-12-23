import { auditUser } from '@/lib/audit/route';
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { requireCampaignUser, requireCampaignSender } from '@/lib/campaignAuth';
import { sendVerdict } from '@/lib/org/sendAuth';
import { checkSenderChoice, checkWaSenderChoice, mailboxForCampaign, NO_ORG_MAILBOX_MESSAGE } from '@/lib/org/sender';
import { followRule } from '@/lib/automation';
import { cleanEmail, needsFollowUp, stageOf, statsOf, validateCampaignFields } from '@/lib/outreachCampaign';
import { autoFollowUpsOn, sanitizeAutomation, toCampaignFields, validateAutomation } from '@/lib/automation';

export const dynamic = 'force-dynamic';

type Ctx = { params: { id: string } };

/** GET — one campaign with every lead, its stage, and the dashboard numbers. */
export async function GET(req: NextRequest, { params }: Ctx) {
  const user = await requireCampaignUser(req);
  if (!user.ok) return user.response;

  const campaign = await prisma.outreachCampaign.findFirst({ where: { id: params.id, ...(await user.scope()).where } });
  if (!campaign) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const [leads, mailbox] = await Promise.all([
    prisma.outreachLead.findMany({
      where: { AND: [{ campaignId: campaign.id }, (await user.scope()).leadWhere] },
      orderBy: [{ createdAt: 'asc' }, { email: 'asc' }],
      // The token is the secret behind the open pixel and unsubscribe link, so it stays server-side.
      select: {
        id: true, email: true, name: true, business: true, website: true, status: true, sentAt: true, lastSentAt: true,
        followUpsSent: true, customBody: true, openedAt: true, openCount: true, clickedAt: true, clickCount: true, repliedAt: true, outcome: true, unsubscribedAt: true, error: true, stage: true, pausedUntil: true, replyClass: true, demoAt: true, dealValue: true,
      },
    }),
    mailboxForCampaign(campaign, user.userId),
  ]);
  const now = Date.now();
  const rule = { ...campaign, ...followRule(campaign) };
  return NextResponse.json({
    mailboxReady: !!mailbox,
    campaign,
    stats: statsOf(leads, rule, now),
    personalised: leads.filter((l) => l.status === 'queued' && l.customBody).length,
    leads: leads.map(({ customBody, stage: pipelineStage, ...l }) => ({ ...l, pipelineStage, personalised: !!customBody, stage: stageOf({ ...l, stage: pipelineStage }, rule, now), followUpDue: needsFollowUp({ ...l, stage: pipelineStage }, rule, now) })),
  });
}

/**
 * PATCH — edit the wording and limits, start or pause the campaign, or record replies.
 * Body: any editable field, plus { action: 'run' | 'pause' } or { repliedEmails: string[] }.
 */
export async function PATCH(req: NextRequest, { params }: Ctx) {
  const user = await requireCampaignUser(req);
  if (!user.ok) return user.response;

  const campaign = await prisma.outreachCampaign.findFirst({ where: { id: params.id, ...(await user.scope()).where } });
  if (!campaign) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const body = await req.json().catch(() => ({})) as Record<string, unknown>;

  // An automation plan from the builder: saved whole, and the part the engine runs is copied into the campaign fields.
  let automation: ReturnType<typeof sanitizeAutomation> = null;
  if (body.automation !== undefined) {
    automation = sanitizeAutomation(body.automation);
    const issues = automation ? validateAutomation(automation) : ['The automation has no usable email.'];
    if (!automation || issues.length) return NextResponse.json({ error: issues[0] }, { status: 400 });
    Object.assign(body, toCampaignFields(automation));
  }

  const v = validateCampaignFields(body, true);
  if (!v.ok) return NextResponse.json({ error: v.error }, { status: 400 });
  const sc = await user.scope();
  const sender = await checkSenderChoice(body.senderKind, { orgId: campaign.orgId, role: sc.role });
  if (!sender.ok) return NextResponse.json({ error: sender.error }, { status: sender.status });
  if (sender.kind && sender.kind !== campaign.senderKind && campaign.status === 'running') return NextResponse.json({ error: 'Pause the campaign before changing who it sends from.' }, { status: 409 });

  const waSender = await checkWaSenderChoice(body.waSenderKind, { orgId: campaign.orgId, role: sc.role });
  if (!waSender.ok) return NextResponse.json({ error: waSender.error }, { status: waSender.status });
  if (waSender.kind && waSender.kind !== campaign.waSenderKind && campaign.status === 'running') return NextResponse.json({ error: 'Pause the campaign before changing its WhatsApp number.' }, { status: 409 });

  let replied = 0;
  if (Array.isArray(body.repliedEmails)) {
    const emails = body.repliedEmails.filter((e): e is string => typeof e === 'string').map(cleanEmail).slice(0, 2000);
    if (emails.length) {
      const res = await prisma.outreachLead.updateMany({
        where: { campaignId: campaign.id, email: { in: emails }, sentAt: { not: null }, repliedAt: null },
        data: { repliedAt: new Date() },
      });
      replied = res.count;
    }
  }

  const data: Record<string, unknown> = { ...v.data };
  if (sender.kind) data.senderKind = sender.kind;
  if (waSender.kind) data.waSenderKind = waSender.kind;
  // Automatic follow-ups are an explicit choice made here, not part of a plan: a re-saved plan keeps whatever the owner chose.
  const keepAuto = autoFollowUpsOn(campaign.automation);
  if (automation) data.automation = { ...automation, ...(keepAuto ? { autoFollowUps: true } : {}) } as unknown as object;
  if (body.autoFollowUps !== undefined) {
    if (typeof body.autoFollowUps !== 'boolean') return NextResponse.json({ error: 'autoFollowUps must be true or false.' }, { status: 400 });
    const plan = automation ?? sanitizeAutomation(campaign.automation);
    if (!plan) return NextResponse.json({ error: 'Automatic follow-ups need a campaign built in the Automation builder, so there is a follow-up sequence to run.' }, { status: 400 });
    if (body.autoFollowUps) {
      const sender = await requireCampaignSender(req);
      if (!sender.ok) return sender.response;
      if (plan.emails.length < 2) return NextResponse.json({ error: 'This campaign has no follow-up emails to send.' }, { status: 400 });
    }
    data.automation = { ...plan, ...(body.autoFollowUps ? { autoFollowUps: true } : {}) } as unknown as object;
  }
  if (body.action === 'run') {
    const sender = await requireCampaignSender(req);
    if (!sender.ok) return sender.response;
    const verdict = sendVerdict({ userId: user.userId, role: sc.role }, campaign);
    if (!verdict.ok) return NextResponse.json({ error: verdict.error }, { status: verdict.status });
    if (!(await mailboxForCampaign(campaign, campaign.userId))) {
      return NextResponse.json({ error: campaign.senderKind === 'org' ? NO_ORG_MAILBOX_MESSAGE : 'Connect your own email in Settings → Email first. Campaigns send from your mailbox so replies reach you.', code: 'NO_MAILBOX' }, { status: 400 });
    }
    const queued = await prisma.outreachLead.count({ where: { campaignId: campaign.id, status: 'queued' } });
    if (queued === 0) return NextResponse.json({ error: 'There is nobody left to send to. Upload some leads first.' }, { status: 400 });
    data.status = 'running';
    data.startedAt = campaign.startedAt ?? new Date();
  } else if (body.action === 'pause') {
    data.status = 'paused';
  } else if (body.action !== undefined) {
    return NextResponse.json({ error: 'Unknown action' }, { status: 400 });
  }

  const updated = Object.keys(data).length
    ? await prisma.outreachCampaign.update({ where: { id: campaign.id }, data })
    : campaign;
  const base = { targetType: 'campaign', targetId: campaign.id, targetName: campaign.name };
  if (body.action === 'run') await auditUser(req, user, { ...base, action: 'campaign.launched', before: { status: campaign.status }, after: { status: 'running' } });
  else if (body.action === 'pause') await auditUser(req, user, { ...base, action: 'campaign.paused', before: { status: campaign.status }, after: { status: 'paused' } });
  if (data.senderKind && data.senderKind !== campaign.senderKind) await auditUser(req, user, { ...base, action: 'campaign.sender_changed', before: { senderKind: campaign.senderKind }, after: { senderKind: data.senderKind } });
  const edited = Object.keys(data).filter((k) => !['status', 'startedAt', 'senderKind'].includes(k));
  if (edited.length) await auditUser(req, user, { ...base, action: 'campaign.updated', meta: { fields: edited.slice(0, 20) } });
  return NextResponse.json({ campaign: updated, replied });
}

/** DELETE — removes the campaign and its history. */
export async function DELETE(req: NextRequest, { params }: Ctx) {
  const user = await requireCampaignUser(req);
  if (!user.ok) return user.response;
  const res = await prisma.outreachCampaign.deleteMany({ where: { id: params.id, ...(await user.scope()).where } });
  if (res.count === 0) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  await auditUser(req, user, { action: 'campaign.deleted', targetType: 'campaign', targetId: params.id });
  return NextResponse.json({ ok: true });
}
