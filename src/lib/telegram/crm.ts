import { prisma } from '@/lib/prisma';
import { sendMessageFull } from '@/lib/agents/telegram';
import { logInteraction } from '@/lib/crm/core/service';
import { recordAgentAudit } from '@/lib/audit/service';
import { openToken, redactTokens } from './bots';

/**
 * A Telegram Studio conversation is stored like any other chat (CustomAgentChat, mirrored to CrmConversation), keyed by this id. It carries the bot,
 * so the same person talking to two bots is two conversations, and a staff reply always leaves through the bot the customer wrote to.
 */
export const tgExternalId = (botId: string, chatId: string) => `tg:${botId}:${chatId}`;
export function parseTgExternalId(x: string | null | undefined): { botId: string; chatId: string } | null {
  const m = /^tg:([A-Za-z0-9]{10,40}):(-?\d{1,20})$/.exec(x ?? ''); return m ? { botId: m[1], chatId: m[2] } : null;
}

const display = (c: { firstName: string | null; lastName: string | null; username: string | null }) => {
  const n = [c.firstName, c.lastName].filter(Boolean).join(' ').trim();
  return n || (c.username ? `@${c.username}` : '');
};

/** How a Telegram person is shown when they have not given a name yet. Never used to match or merge records. */
export async function telegramIdentity(externalId: string | null | undefined): Promise<{ label: string; name: string } | null> {
  const p = parseTgExternalId(externalId); if (!p) return null;
  const c = await prisma.telegramContact.findUnique({ where: { botId_telegramUserId: { botId: p.botId, telegramUserId: p.chatId } }, select: { firstName: true, lastName: true, username: true } });
  if (!c) return null; const d = display(c);
  return { label: c.username && d !== `@${c.username}` ? `${d} (@${c.username})` : d, name: [c.firstName, c.lastName].filter(Boolean).join(' ').trim() };
}

/**
 * After the agent has answered: when the conversation has been linked to a CRM contact (the person gave an email or phone), remember it on the
 * Telegram contact, and put one line in the CRM timeline the first time. Matching itself stays with the CRM's own email/phone rules.
 */
export async function linkContactToCrm(botId: string, chatId: string, crmChatId: string): Promise<void> {
  try {
    const conv = await prisma.crmConversation.findUnique({ where: { chatId: crmChatId }, select: { orgId: true, contactId: true, leadId: true, agentId: true } });
    if (!conv?.contactId) return;
    const tc = await prisma.telegramContact.findUnique({ where: { botId_telegramUserId: { botId, telegramUserId: chatId } }, include: { bot: { select: { username: true, orgId: true } } } });
    if (!tc || tc.bot.orgId !== conv.orgId || tc.crmContactId === conv.contactId) return;
    await prisma.telegramContact.update({ where: { id: tc.id }, data: { crmContactId: conv.contactId } });
    const agent = await prisma.customAgent.findFirst({ where: { id: conv.agentId, orgId: conv.orgId }, select: { id: true, orgId: true, name: true } });
    if (agent) await recordAgentAudit(prisma, agent, { action: 'telegram.lead.captured', targetType: 'crm_lead', targetId: conv.leadId ?? conv.contactId, description: `Lead captured on Telegram${tc.bot.username ? ` via @${tc.bot.username}` : ''}`, dedupeKey: `tglead:${tc.id}:${conv.contactId}` });
    await logInteraction(prisma, { orgId: conv.orgId, contactId: conv.contactId, leadId: conv.leadId, kind: 'chat', summary: `Chatting on Telegram${tc.username ? ` as @${tc.username}` : ''}${tc.bot.username ? ` with @${tc.bot.username}` : ''}.`, refType: 'telegram_contact', refId: tc.id });
  } catch (e) { console.error('[telegram-crm] link failed:', e instanceof Error ? redactTokens(e.message).slice(0, 160) : 'error'); }
}

/** What the conversation screen shows about the Telegram side: who, through which bot, and any message that could not be delivered. */
export async function telegramInfo(orgId: string, externalId: string | null | undefined) {
  const p = parseTgExternalId(externalId); if (!p) return null;
  const bot = await prisma.telegramBot.findFirst({ where: { id: p.botId, orgId }, select: { id: true, name: true, username: true, status: true, deletedAt: true } });
  if (!bot) return null;
  const [contact, failed] = await Promise.all([
    prisma.telegramContact.findUnique({ where: { botId_telegramUserId: { botId: bot.id, telegramUserId: p.chatId } }, select: { username: true, firstName: true, lastName: true, isBlocked: true, firstSeenAt: true, lastSeenAt: true } }),
    prisma.telegramUpdate.findMany({ where: { botId: bot.id, chatId: p.chatId, status: 'failed', attempts: { gte: 5 } }, orderBy: { receivedAt: 'desc' }, take: 3, select: { lastError: true, receivedAt: true } }),
  ]);
  return { bot: { name: bot.name, username: bot.username, connected: !bot.deletedAt && bot.status !== 'disconnected' }, person: contact ? { username: contact.username, name: display(contact), blocked: contact.isBlocked, firstSeenAt: contact.firstSeenAt } : null, undelivered: failed.map((f) => ({ at: f.receivedAt, reason: f.lastError })) };
}

/** unsure: Telegram could not be reached or answered badly, so the message may have been sent. */
export class StaffSendError extends Error { constructor(public status: number, message: string, public unsure = false) { super(message); } }

/** A staff member's reply, sent through the bot the customer wrote to. Throws (and so saves nothing) if Telegram does not accept it. */
export async function sendStaffReply(orgId: string, externalId: string, text: string): Promise<void> {
  const p = parseTgExternalId(externalId); if (!p) throw new StaffSendError(409, 'This Telegram conversation is not linked to a bot.');
  const bot = await prisma.telegramBot.findFirst({ where: { id: p.botId, orgId, deletedAt: null } });
  const token = bot && bot.status !== 'disconnected' ? openToken(bot) : null;
  if (!bot || !token) throw new StaffSendError(409, 'This Telegram bot is no longer connected.');
  const r = await sendMessageFull(token, p.chatId, text);
  if (r.ok) return;
  if (r.error_code === 403) { await prisma.telegramContact.updateMany({ where: { botId: bot.id, telegramUserId: p.chatId }, data: { isBlocked: true } }); throw new StaffSendError(409, 'This person has blocked the bot, so nothing was sent.'); }
  throw new StaffSendError(502, 'Telegram did not accept the message. Nothing was sent.', !r.error_code || r.error_code >= 500);
}
