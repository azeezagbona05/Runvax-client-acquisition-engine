import { prisma } from '@/lib/prisma';
import { checkRecipient } from '@/lib/acquisition/recipientGuard';
import { dailyCapFor } from '@/lib/waWarmup';
import { logAgent } from '@/lib/acqReplies';
import { HARD_DAILY_MAX, startOfToday } from '@/lib/outreachCampaign';
import { loadOrgWa } from '@/lib/org/integrations';
import { sendVerdict } from '@/lib/org/sendAuth';
import { can, type Role } from '@/lib/org/roles';

const GRAPH = 'https://graph.facebook.com/v20.0';
export const WA_BATCH = 5;
const GAP_MS = 1500;

export interface WaState {
  /** Why WhatsApp can't send yet, or null when it can. */
  blocker: string | null;
  withPhone: number;
  waiting: number;
  sent: number;
  sentToday: number;
  cap: number;
  failed: number;
}

type WaCampaign = { id: string; userId: string; status: string; dailyCap: number; orgId: string | null; waSenderKind: string };
/** `where` is the caller's campaign scope (from `ownerScope`); `role` their role in the active organization (null when organization reads are off). */
export type WaAccess = { where: object; role: string | null };
type WaCreds = { ok: true; phoneNumberId: string; accessToken: string; templateName: string } | { ok: false; blocker: string };

/**
 * Whose WhatsApp number and warm-up history a campaign uses. Explicit per campaign (`waSenderKind`): the creator's own number, or the
 * organization's. Warm-up counters are per NUMBER, so the two never share a daily cap.
 */
const counterWhere = (c: WaCampaign, userId: string) => (c.waSenderKind === 'org' && c.orgId ? { lead: { campaign: { orgId: c.orgId, waSenderKind: 'org' } } } : { userId, lead: { campaign: { waSenderKind: 'personal' } } });

async function credsFor(c: WaCampaign, userId: string, role: string | null): Promise<WaCreds> {
  if (c.waSenderKind === 'org') {
    if (!c.orgId) return { ok: false, blocker: 'There is no organization to send from.' };
    if (!role || !can(role as Role, 'integration.use')) return { ok: false, blocker: "Your role cannot send from the organization's WhatsApp number." };
    return loadOrgWa(c.orgId);
  }
  // A personal number belongs to one person: a teammate driving the same campaign never sends from it.
  if (c.userId !== userId) return { ok: false, blocker: "This campaign sends from its creator's own WhatsApp number. Only they can send it." };
  const s = await prisma.userSettings.findUnique({ where: { userId }, select: { waPhoneNumberId: true, waAccessToken: true, waTemplateName: true, waTemplateStatus: true } });
  if (!s?.waPhoneNumberId || !s.waAccessToken) return { ok: false, blocker: 'Connect WhatsApp in Integrations first.' };
  if (!s.waTemplateName || s.waTemplateStatus !== 'APPROVED') return { ok: false, blocker: 'Your WhatsApp message template is not approved by Meta yet. Finish the template step in Integrations.' };
  return { ok: true, phoneNumberId: s.waPhoneNumberId, accessToken: s.waAccessToken, templateName: s.waTemplateName };
}

/** Distinct days this number has sent a campaign WhatsApp message in the last 60 days: drives the warm-up cap. */
async function activeDays(c: WaCampaign, userId: string): Promise<number> {
  const rows = await prisma.leadWhatsApp.findMany({ where: { ...counterWhere(c, userId), sentAt: { gte: new Date(Date.now() - 60 * 86_400_000) } }, select: { sentAt: true } });
  return new Set(rows.map((r) => r.sentAt!.toISOString().slice(0, 10))).size;
}

/** The campaign if this user may drive it (their own, or an organization campaign visible in their scope). `scopeWhere` comes from `ownerScope`. */
async function loadCampaign(campaignId: string, scopeWhere: object): Promise<WaCampaign | null> {
  return prisma.outreachCampaign.findFirst({ where: { AND: [{ id: campaignId }, scopeWhere] }, select: { id: true, userId: true, status: true, dailyCap: true, orgId: true, waSenderKind: true } });
}

export async function waState(userId: string, campaignId: string, access: WaAccess = { where: { userId }, role: null }): Promise<WaState> {
  const empty = { withPhone: 0, waiting: 0, sent: 0, sentToday: 0, cap: 0, failed: 0 };
  const c = await loadCampaign(campaignId, access.where);
  if (!c) return { blocker: 'Campaign not found.', ...empty };
  const [creds, rows, today, days] = await Promise.all([
    credsFor(c, userId, access.role),
    prisma.leadWhatsApp.findMany({ where: { campaignId }, select: { sentAt: true, error: true, lead: { select: { status: true, unsubscribedAt: true, repliedAt: true, outcome: true } } } }),
    prisma.leadWhatsApp.count({ where: { ...counterWhere(c, userId), sentAt: { gte: startOfToday() } } }),
    activeDays(c, userId),
  ]);
  const sendable = (r: (typeof rows)[number]) => !r.sentAt && !r.error && !r.lead.unsubscribedAt && !r.lead.repliedAt && r.lead.outcome !== 'not_interested' && r.lead.status !== 'unsubscribed' && r.lead.status !== 'skipped';
  return {
    blocker: creds.ok ? null : creds.blocker, withPhone: rows.length, waiting: rows.filter(sendable).length, sent: rows.filter((r) => r.sentAt).length,
    sentToday: today, cap: Math.min(dailyCapFor(days + (today === 0 ? 1 : 0)), HARD_DAILY_MAX), failed: rows.filter((r) => r.error).length,
  };
}

export interface WaBatch { sent: number; failed: number; blocked: number; remainingToday: number; message?: string }

/** Sends the approved template to the next few campaign contacts who have a phone. Warm-up capped, opted-out contacts excluded, every recipient checked first. */
export async function sendWhatsAppBatch(userId: string, campaignId: string, access: WaAccess = { where: { userId }, role: null }): Promise<WaBatch | { error: string }> {
  const campaign = await loadCampaign(campaignId, access.where);
  if (!campaign) return { error: 'Campaign not found.' };
  const verdict = sendVerdict({ userId, role: access.role }, { ...campaign, channel: 'whatsapp', senderKind: 'personal' });
  if (!verdict.ok) return { error: verdict.error };
  if (campaign.status !== 'running') return { error: 'Run the campaign first. WhatsApp messages go out only while it is running.' };
  const creds = await credsFor(campaign, userId, access.role); // the chosen number only: never falls back to the other one
  if (!creds.ok) return { error: creds.blocker };
  const st = await waState(userId, campaignId, access);
  const room = Math.max(0, Math.min(st.cap, campaign.dailyCap) - st.sentToday);
  if (room === 0) return { sent: 0, failed: 0, blocked: 0, remainingToday: 0, message: `Today's WhatsApp limit (${Math.min(st.cap, campaign.dailyCap)}) is reached. It grows as your number builds a sending history, to protect it from being flagged.` };

  const rows = await prisma.leadWhatsApp.findMany({
    where: { campaignId, sentAt: null, error: null, lead: { unsubscribedAt: null, repliedAt: null, status: { notIn: ['unsubscribed', 'skipped'] }, OR: [{ outcome: null }, { outcome: { not: 'not_interested' } }] } },
    include: { lead: { select: { id: true, orgId: true, email: true, name: true, business: true } } }, orderBy: { createdAt: 'asc' }, take: Math.min(WA_BATCH, room),
  });
  let sent = 0, failed = 0, blocked = 0;
  for (const r of rows) {
    const verdict = await checkRecipient(r.userId, { email: r.lead.email, phone: r.phone, orgId: r.lead.orgId });
    if (!verdict.allowed) {
      if (verdict.code === 'check_unavailable') return { error: verdict.message };
      await prisma.leadWhatsApp.update({ where: { id: r.id }, data: { error: verdict.message.slice(0, 480) } });
      blocked++; continue;
    }
    // Claim first so two overlapping requests can never message the same person twice.
    const claim = await prisma.leadWhatsApp.updateMany({ where: { id: r.id, sentAt: null }, data: { sentAt: new Date() } });
    if (claim.count === 0) continue;
    const label = r.lead.business || r.lead.name || r.phone;
    try {
      const res = await fetch(`${GRAPH}/${creds.phoneNumberId}/messages`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${creds.accessToken}` },
        body: JSON.stringify({ messaging_product: 'whatsapp', to: r.phone, type: 'template', template: { name: creds.templateName, language: { code: 'en' }, components: [{ type: 'body', parameters: [{ type: 'text', text: label.slice(0, 100) }] }] } }),
        signal: AbortSignal.timeout(15_000),
      });
      const d = await res.json() as { messages?: Array<{ id: string }>; error?: { message?: string; error_data?: { details?: string } } };
      if (!res.ok || d.error) throw new Error(d.error?.error_data?.details ?? d.error?.message ?? 'Meta refused the message');
      await prisma.leadWhatsApp.update({ where: { id: r.id }, data: { messageId: d.messages?.[0]?.id ?? null } });
      await logAgent(r.userId, 'outreach', `Messaged ${label} on WhatsApp`, 'Sent your approved WhatsApp template.', campaignId, r.lead.id);
      sent++;
    } catch (e) {
      await prisma.leadWhatsApp.update({ where: { id: r.id }, data: { sentAt: null, error: (e instanceof Error ? e.message : 'Send failed').slice(0, 480) } });
      failed++;
    }
    if (rows.indexOf(r) < rows.length - 1) await new Promise((x) => setTimeout(x, GAP_MS));
  }
  return { sent, failed, blocked, remainingToday: Math.max(0, room - sent) };
}
