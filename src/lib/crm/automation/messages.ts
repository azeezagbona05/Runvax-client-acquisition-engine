/**
 * Automation steps that message a customer on WhatsApp or Telegram. Same engine, log, approval, hours and limits as email; only the way out differs.
 * A message goes only to someone who has already written to the business there, through the number or bot they wrote to, and never to someone who
 * asked for no automatic messages. On WhatsApp, free text is only allowed for 24 hours after the customer last wrote; later, only a template Meta approved.
 */
import { prisma } from '@/lib/prisma';
import { recordAuditSafe } from '@/lib/audit/service';
import { parseWaExternalId } from '@/lib/whatsapp/crm';
import { sendStaffReply as sendWhatsApp, sendStaffTemplate, WaStaffSendError } from '@/lib/whatsapp/staff';
import { analyse, checkParams, render } from '@/lib/whatsapp/templates';
import { windowOpen } from '@/lib/whatsapp/window';
import { parseTgExternalId, sendStaffReply as sendTelegram, StaffSendError } from '@/lib/telegram/crm';
import { logInteraction } from '../core/service';
import { MESSAGE_MODES, type MessageConfig } from './constants';
import { letBackIn } from '../core/doNotContact';

export type Channel = (typeof MESSAGE_MODES)[number];
export const isMessage = (mode: string): mode is Channel => (MESSAGE_MODES as readonly string[]).includes(mode);
export const channelsOf = (steps: { mode: string }[]): Channel[] => MESSAGE_MODES.filter((c) => steps.some((s) => s.mode === c));
export const CHANNEL_NAME: Record<Channel, string> = { whatsapp: 'WhatsApp', telegram: 'Telegram' };

export interface Route { chatId: string; externalId: string; phone: string | null; connectionId: string | null }
export type Reach = { route: Route; why?: undefined } | { route?: undefined; why: 'no_chat' | 'opted_out' | 'blocked' | 'team_handling' | 'window_closed' | 'not_connected' };

/** Has the team recorded that this customer wants no automatic messages there? */
const chatOff = async (orgId: string, contactId: string, channel: Channel) => {
  const c = await prisma.crmContact.findFirst({ where: { id: contactId, orgId }, select: { whatsappOptOutAt: true, telegramOptOutAt: true } });
  return !!(channel === 'whatsapp' ? c?.whatsappOptOutAt : c?.telegramOptOutAt);
};

/** Can this customer be messaged there now, and through which conversation? Asked before a message is drafted and again before it is sent. */
export async function findRoute(orgId: string, contactId: string, channel: Channel, o: { template?: boolean; now?: Date } = {}): Promise<Reach> {
  if (await chatOff(orgId, contactId, channel)) return { why: 'opted_out' };
  const convs = await prisma.crmConversation.findMany({ where: { orgId, contactId, channel }, orderBy: [{ lastVisitorAt: 'desc' }, { createdAt: 'desc' }], take: 20, select: { chatId: true, status: true, takeoverBy: true } });
  if (!convs.length) return { why: 'no_chat' };
  const ext = new Map((await prisma.customAgentChat.findMany({ where: { id: { in: convs.map((c) => c.chatId) }, agent: { orgId } }, select: { id: true, externalId: true } })).map((c) => [c.id, c.externalId]));
  const found: { conv: (typeof convs)[number]; externalId: string; row: string; person: string }[] = [];
  for (const conv of convs) {
    const externalId = ext.get(conv.chatId) ?? '';
    const wa = channel === 'whatsapp' ? parseWaExternalId(externalId) : null, tg = channel === 'telegram' ? parseTgExternalId(externalId) : null;
    if (wa) found.push({ conv, externalId, row: wa.phoneRowId, person: wa.waId }); else if (tg) found.push({ conv, externalId, row: tg.botId, person: tg.chatId });
  }
  if (!found.length) return { why: 'no_chat' };
  // One "stop" counts for every number or bot of this business on that channel.
  const first = found[0], pairs = found.map((f) => ({ row: f.row, person: f.person }));
  if (channel === 'whatsapp') {
    const people = await prisma.whatsAppContact.findMany({ where: { orgId, OR: pairs.map((p) => ({ phoneRowId: p.row, waId: p.person })) }, select: { phoneRowId: true, waId: true, optedOutAt: true, lastInboundAt: true } });
    if (people.some((p) => p.optedOutAt)) return { why: 'opted_out' };
    if (first.conv.takeoverBy && first.conv.status === 'open') return { why: 'team_handling' };
    const number = await prisma.whatsAppPhoneNumber.findFirst({ where: { id: first.row, orgId, liveKey: { not: null }, connection: { status: 'connected' } }, select: { connectionId: true } });
    if (!o.template && !windowOpen(people.find((p) => p.phoneRowId === first.row && p.waId === first.person)?.lastInboundAt, (o.now ?? new Date()).getTime())) return { why: 'window_closed' };
    if (!number) return { why: 'not_connected' };
    return { route: { chatId: first.conv.chatId, externalId: first.externalId, phone: `+${first.person}`, connectionId: number.connectionId } };
  }
  const people = await prisma.telegramContact.findMany({ where: { orgId, OR: pairs.map((p) => ({ botId: p.row, telegramUserId: p.person })) }, select: { botId: true, telegramUserId: true, optedOutAt: true, isBlocked: true } });
  if (people.some((p) => p.optedOutAt)) return { why: 'opted_out' };
  if (people.find((p) => p.botId === first.row && p.telegramUserId === first.person)?.isBlocked) return { why: 'blocked' };
  if (first.conv.takeoverBy && first.conv.status === 'open') return { why: 'team_handling' };
  if (!(await prisma.telegramBot.count({ where: { id: first.row, orgId, deletedAt: null, status: { not: 'disconnected' } } }))) return { why: 'not_connected' };
  return { route: { chatId: first.conv.chatId, externalId: first.externalId, phone: null, connectionId: null } };
}

/** The approved template a step uses, or null when it has gone, lost its approval or changed its blanks. */
export async function usableTemplate(orgId: string, c: MessageConfig) {
  if (!c.templateId) return null;
  const t = await prisma.whatsAppTemplate.findFirst({ where: { id: c.templateId, orgId, status: 'APPROVED', connection: { status: { not: 'disconnected' } } } });
  const a = t ? analyse(t.category, t.components) : null;
  return t && a?.sendable && a.variableCount === (c.params ?? []).length ? { id: t.id, name: t.name, connectionId: t.connectionId, body: a.body, variableCount: a.variableCount } : null;
}
export const fillTemplate = (body: string, count: number, params: string[]) => render(body, checkParams(count, params));

export type SendResult = { ok: true; text: string } | { ok: false; message: string; /** Whether it reached the customer is unknown, so it must not simply be sent again. */ unsure: boolean; retry: boolean };
export async function sendMessage(orgId: string, channel: Channel, route: Route, body: string, template: MessageConfig | null): Promise<SendResult> {
  try {
    let text = body;
    if (channel === 'telegram') await sendTelegram(orgId, route.externalId, body);
    else if (template?.templateId) text = await sendStaffTemplate(orgId, null, route.externalId, template.templateId, template.params ?? [], route.chatId);
    else await sendWhatsApp(orgId, route.externalId, body, route.chatId);
    return { ok: true, text };
  } catch (e) {
    const known = e instanceof WaStaffSendError || e instanceof StaffSendError;
    // Anything unexpected may have happened after the channel accepted it.
    return { ok: false, message: (known ? e.message : 'Sending was interrupted.').slice(0, 280), unsure: !known || e.unsure, retry: known && !e.unsure && e.status === 502 };
  }
}

/** What an organization needs before such a step can be switched on. */
export async function channelReady(orgId: string, channel: Channel): Promise<boolean> {
  return channel === 'whatsapp'
    ? (await prisma.whatsAppPhoneNumber.count({ where: { orgId, liveKey: { not: null }, connection: { status: 'connected' } } })) > 0
    : (await prisma.telegramBot.count({ where: { orgId, deletedAt: null, status: 'active' } })) > 0;
}

// ── "Stop" and "start" ───────────────────────────────────────────────────────────────────────────────────────────────
/** Only the bot command, or a message that is nothing but the word, so "don't stop the order" is never taken for it. */
export const asksToStop = (text: string) => /^\s*(\/stop\b[^]*|(stop|unsubscribe|opt[\s-]?out)\s*[.!]*\s*)$/i.test(text);
export const asksToStart = (text: string) => /^\s*(\/start\b[^]*|start\s*[.!]*\s*)$/i.test(text);

/** End the open automations that would reach this customer there, and drop what is still waiting to go. Automations that do not use that channel carry on. */
export async function stopChannelRuns(orgId: string, contactId: string, channel: Channel | 'email'): Promise<void> {
  const uses = channel === 'email' ? { in: ['template', 'ai'] } : channel;
  const runs = (await prisma.crmAutomationRun.findMany({ where: { orgId, contactId, status: { in: ['active', 'paused'] }, automation: { steps: { some: { mode: uses } } } }, select: { id: true } })).map((r) => r.id);
  await prisma.crmAutomationRun.updateMany({ where: { id: { in: runs }, status: { in: ['active', 'paused'] } }, data: { status: 'stopped', stopReason: 'opted_out', endedAt: new Date(), nextAt: null } });
  // An email has no channel on its row.
  await prisma.crmAutomationSend.updateMany({ where: { orgId, contactId, status: { in: ['pending_approval', 'scheduled'] }, OR: [{ runId: { in: runs } }, { channel: channel === 'email' ? null : channel }] }, data: { status: 'skipped', skipReason: 'opted_out' } });
}

/** The numbers or bots of this organization a contact has written to on that channel. */
async function chatPeople(orgId: string, contactId: string, channel: Channel) {
  const convs = await prisma.crmConversation.findMany({ where: { orgId, contactId, channel }, select: { chatId: true } });
  const chats = await prisma.customAgentChat.findMany({ where: { id: { in: convs.map((c) => c.chatId) }, channel, agent: { orgId } }, select: { externalId: true } });
  return chats.flatMap((c) => {
    const wa = channel === 'whatsapp' ? parseWaExternalId(c.externalId) : null, tg = channel === 'telegram' ? parseTgExternalId(c.externalId) : null;
    return wa ? [{ row: wa.phoneRowId, person: wa.waId }] : tg ? [{ row: tg.botId, person: tg.chatId }] : [];
  });
}

export interface ChatChoice { off: boolean; since: Date | null; /** The customer sent STOP there. */ byCustomer: boolean; /** They have written to the business there, so it could reach them. */ known: boolean }
export async function chatChoice(orgId: string, contactId: string, channel: Channel): Promise<ChatChoice> {
  const [c, people] = await Promise.all([prisma.crmContact.findFirst({ where: { id: contactId, orgId }, select: { whatsappOptOutAt: true, telegramOptOutAt: true } }), chatPeople(orgId, contactId, channel)]);
  const stopped = !people.length ? null : channel === 'whatsapp'
    ? await prisma.whatsAppContact.findFirst({ where: { orgId, optedOutAt: { not: null }, OR: people.map((p) => ({ phoneRowId: p.row, waId: p.person })) }, select: { optedOutAt: true } })
    : await prisma.telegramContact.findFirst({ where: { orgId, optedOutAt: { not: null }, OR: people.map((p) => ({ botId: p.row, telegramUserId: p.person })) }, select: { optedOutAt: true } });
  const mine = (channel === 'whatsapp' ? c?.whatsappOptOutAt : c?.telegramOptOutAt) ?? null;
  return { off: !!mine || !!stopped, since: stopped?.optedOutAt ?? mine, byCustomer: !!stopped, known: people.length > 0 };
}

/** The team records a customer's choice for one chat channel. Switching it back on also lifts their earlier STOP, so it is only for when they have asked. */
export async function setChatChoice(orgId: string, contactId: string, channel: Channel, optedOut: boolean, actorId: string | null): Promise<void> {
  const before = await chatChoice(orgId, contactId, channel), col = `${channel}OptOutAt` as const;
  if (before.off !== optedOut) {
    await prisma.crmContact.updateMany({ where: { id: contactId, orgId }, data: { [col]: optedOut ? new Date() : null } });
    if (!optedOut) for (const p of await chatPeople(orgId, contactId, channel)) {
      if (channel === 'whatsapp') await prisma.whatsAppContact.updateMany({ where: { orgId, phoneRowId: p.row, waId: p.person }, data: { optedOutAt: null } });
      else await prisma.telegramContact.updateMany({ where: { orgId, botId: p.row, telegramUserId: p.person }, data: { optedOutAt: null } });
    }
    await logInteraction(prisma, { orgId, contactId, kind: 'optout', summary: optedOut ? `Automatic ${CHANNEL_NAME[channel]} messages were switched off by your team.` : `Automatic ${CHANNEL_NAME[channel]} messages were switched back on by your team (the customer asked to hear from you again).`, actorId });
  }
  if (optedOut) await stopChannelRuns(orgId, contactId, channel);
  else if (channel === 'whatsapp') await letBackIn(orgId, contactId, 'phone');
}

/** Remember it for this person on this number or bot, and end the automations that would message them there. Answering their own messages is not affected. */
export async function setMessageOptOut(channel: Channel, orgId: string, row: string, person: string, optedOut: boolean): Promise<void> {
  const data = { optedOutAt: optedOut ? new Date() : null }, was = optedOut ? { optedOutAt: null } : { optedOutAt: { not: null } };
  const changed = channel === 'whatsapp'
    ? await prisma.whatsAppContact.updateMany({ where: { orgId, phoneRowId: row, waId: person, ...was }, data })
    : await prisma.telegramContact.updateMany({ where: { orgId, botId: row, telegramUserId: person, ...was }, data });
  const chats = await prisma.customAgentChat.findMany({ where: { channel, externalId: `${channel === 'whatsapp' ? 'wa' : 'tg'}:${row}:${person}`, agent: { orgId } }, select: { id: true } });
  const convs = await prisma.crmConversation.findMany({ where: { orgId, chatId: { in: chats.map((c) => c.id) }, contactId: { not: null } }, select: { contactId: true } });
  for (const contactId of Array.from(new Set(convs.map((c) => c.contactId!)))) {
    if (optedOut) await stopChannelRuns(orgId, contactId, channel);
    // Asking to hear from the business again lifts what the team had recorded too.
    else await prisma.crmContact.updateMany({ where: { id: contactId, orgId }, data: { [`${channel}OptOutAt`]: null } });
    if (changed.count) await logInteraction(prisma, { orgId, contactId, kind: 'optout', summary: optedOut ? `Asked on ${CHANNEL_NAME[channel]} for no more automatic messages. They have stopped.` : `Asked on ${CHANNEL_NAME[channel]} to hear from you again.` });
  }
  if (changed.count) await recordAuditSafe(prisma, { orgId, actorType: 'system', action: optedOut ? 'crm.messages.opted_out' : 'crm.messages.opted_in', targetType: `${channel}_contact`, targetId: row, meta: { channel } });
}
