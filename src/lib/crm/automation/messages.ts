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

export type Channel = (typeof MESSAGE_MODES)[number];
export const isMessage = (mode: string): mode is Channel => (MESSAGE_MODES as readonly string[]).includes(mode);
export const channelsOf = (steps: { mode: string }[]): Channel[] => MESSAGE_MODES.filter((c) => steps.some((s) => s.mode === c));
export const CHANNEL_NAME: Record<Channel, string> = { whatsapp: 'WhatsApp', telegram: 'Telegram' };

export interface Route { chatId: string; externalId: string; phone: string | null; connectionId: string | null }
export type Reach = { route: Route; why?: undefined } | { route?: undefined; why: 'no_chat' | 'opted_out' | 'blocked' | 'team_handling' | 'window_closed' | 'not_connected' };

/** Can this customer be messaged there now, and through which conversation? Asked before a message is drafted and again before it is sent. */
export async function findRoute(orgId: string, contactId: string, channel: Channel, o: { template?: boolean; now?: Date } = {}): Promise<Reach> {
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

/** Remember it for this person on this number or bot, and end the automations that would message them there. Answering their own messages is not affected. */
export async function setMessageOptOut(channel: Channel, orgId: string, row: string, person: string, optedOut: boolean): Promise<void> {
  const data = { optedOutAt: optedOut ? new Date() : null }, was = optedOut ? { optedOutAt: null } : { optedOutAt: { not: null } };
  const changed = channel === 'whatsapp'
    ? await prisma.whatsAppContact.updateMany({ where: { orgId, phoneRowId: row, waId: person, ...was }, data })
    : await prisma.telegramContact.updateMany({ where: { orgId, botId: row, telegramUserId: person, ...was }, data });
  const chats = await prisma.customAgentChat.findMany({ where: { channel, externalId: `${channel === 'whatsapp' ? 'wa' : 'tg'}:${row}:${person}`, agent: { orgId } }, select: { id: true } });
  const convs = await prisma.crmConversation.findMany({ where: { orgId, chatId: { in: chats.map((c) => c.id) }, contactId: { not: null } }, select: { contactId: true } });
  for (const contactId of Array.from(new Set(convs.map((c) => c.contactId!)))) {
    if (optedOut) {
      const runs = (await prisma.crmAutomationRun.findMany({ where: { orgId, contactId, status: { in: ['active', 'paused'] }, automation: { steps: { some: { mode: channel } } } }, select: { id: true } })).map((r) => r.id);
      await prisma.crmAutomationRun.updateMany({ where: { id: { in: runs }, status: { in: ['active', 'paused'] } }, data: { status: 'stopped', stopReason: 'opted_out', endedAt: new Date(), nextAt: null } });
      await prisma.crmAutomationSend.updateMany({ where: { orgId, contactId, status: { in: ['pending_approval', 'scheduled'] }, OR: [{ runId: { in: runs } }, { channel }] }, data: { status: 'skipped', skipReason: 'opted_out' } });
    }
    if (changed.count) await logInteraction(prisma, { orgId, contactId, kind: 'optout', summary: optedOut ? `Asked on ${CHANNEL_NAME[channel]} for no more automatic messages. They have stopped.` : `Asked on ${CHANNEL_NAME[channel]} to hear from you again.` });
  }
  if (changed.count) await recordAuditSafe(prisma, { orgId, actorType: 'system', action: optedOut ? 'crm.messages.opted_out' : 'crm.messages.opted_in', targetType: `${channel}_contact`, targetId: row, meta: { channel } });
}
