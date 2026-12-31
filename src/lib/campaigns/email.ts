import { prisma } from '@/lib/prisma';
import { sanitizeAutomation, toCampaignFields, validateAutomation } from '@/lib/automation';
import { DEFAULT_DAILY_CAP, validateCampaignFields } from '@/lib/outreachCampaign';
import { sendVerdict } from '@/lib/org/sendAuth';
import { checkSenderChoice, checkWaSenderChoice, mailboxForCampaign, NO_ORG_MAILBOX_MESSAGE } from '@/lib/org/sender';
import type { OwnerScope } from '@/lib/org/scope';

/** Creating and starting email campaigns: one set of rules for the campaign pages and for connected AI apps. */
export const MAX_CAMPAIGNS = 50;
export interface CampaignProblem { ok: false; error: string; status: number; code?: string }

/** Saves a campaign as a draft. Nothing is sent, and nobody is added to it. */
export async function createEmailCampaign(sc: Pick<OwnerScope, 'orgId' | 'role' | 'where' | 'create'>, input: Record<string, unknown>) {
  const body = { ...input }, no = (error: string, status = 400): CampaignProblem => ({ ok: false, error, status });
  let automation: ReturnType<typeof sanitizeAutomation> = null;
  if (body.automation !== undefined) {
    automation = sanitizeAutomation(body.automation);
    const issues = automation ? validateAutomation(automation) : ['The automation has no usable email.'];
    if (!automation || issues.length) return no(issues[0]);
    Object.assign(body, toCampaignFields(automation));
    if (typeof body.name !== 'string' || !body.name.trim()) body.name = automation.name;
  }
  const v = validateCampaignFields(body);
  if (!v.ok) return no(v.error);
  if (await prisma.outreachCampaign.count({ where: sc.where }) >= MAX_CAMPAIGNS) return no(`You have ${MAX_CAMPAIGNS} campaigns already. Delete an old one first.`);
  const sender = await checkSenderChoice(body.senderKind, { orgId: sc.orgId, role: sc.role });
  if (!sender.ok) return no(sender.error, sender.status);
  const waSender = await checkWaSenderChoice(body.waSenderKind, { orgId: sc.orgId, role: sc.role });
  if (!waSender.ok) return no(waSender.error, waSender.status);
  const d = v.data;
  const campaign = await prisma.outreachCampaign.create({
    data: {
      ...sc.create, ...(sender.kind ? { senderKind: sender.kind } : {}), ...(waSender.kind ? { waSenderKind: waSender.kind } : {}), name: d.name!, subject: d.subject!, body: d.body!,
      followUpSubject: d.followUpSubject ?? null, followUpBody: d.followUpBody ?? null,
      followUpAfterDays: d.followUpAfterDays ?? 3, maxFollowUps: d.maxFollowUps ?? 1, dailyCap: d.dailyCap ?? DEFAULT_DAILY_CAP,
      ...(automation ? { automation: automation as unknown as object } : {}),
    },
  });
  return { ok: true as const, campaign, senderKind: sender.kind ?? 'personal' };
}

/** Why this person can't start or resume this campaign, or null when they can. Their plan is checked separately, before this. */
export async function startProblem(actor: { userId: string; role: string | null }, c: { id: string; userId: string; orgId: string | null; senderKind: string }): Promise<CampaignProblem | null> {
  const verdict = sendVerdict(actor, c);
  if (!verdict.ok) return verdict;
  if (!(await mailboxForCampaign(c, c.userId))) return { ok: false, status: 400, code: 'NO_MAILBOX', error: c.senderKind === 'org' ? NO_ORG_MAILBOX_MESSAGE : 'Connect your own email in Settings → Email first. Campaigns send from your mailbox so replies reach you.' };
  if (await prisma.outreachLead.count({ where: { campaignId: c.id, status: 'queued' } }) === 0) return { ok: false, status: 400, error: 'There is nobody left to send to. Upload some leads first.' };
  return null;
}
