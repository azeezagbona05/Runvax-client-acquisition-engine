import { prisma } from '@/lib/prisma';
import { flagConnection, openToken } from './connections';
import { parseWaExternalId } from './crm';
import { downloadMedia, getMediaInfo, redactMeta, sendMedia, sendTemplate, sendText, uploadMedia, WaGraphError } from './graph';
import { checkUpload, inlineOk, safeFilename, safeMime, type MediaRef } from './media';
import { Prisma as PrismaNs, type Prisma } from '@prisma/client';
import { analyse, checkParams, render } from './templates';
import { recordAuditSafe } from '@/lib/audit/service';
import { WaError } from './connections';
import { windowClosesAt, windowOpen } from './window';

/** unsure: the request may have reached Meta before it failed, so the message may have been sent. */
export class WaStaffSendError extends Error { constructor(public status: number, message: string, public unsure = false) { super(message); } }
const mayHaveGone = (e: WaGraphError) => e.kind !== 'config' && (e.status === 0 || e.status >= 500);

const loadNumber = (orgId: string, phoneRowId: string) => prisma.whatsAppPhoneNumber.findFirst({ where: { id: phoneRowId, orgId, liveKey: { not: null } }, include: { connection: true } });

/**
 * A staff member's reply, sent from the number the customer wrote to. Free-form text is only allowed inside Meta's service window, and a message Meta
 * does not accept throws (so the caller saves nothing). Sent messages are recorded like the agent's, so delivery ticks reach the conversation.
 */
export async function sendStaffReply(orgId: string, externalId: string, text: string, chatId: string): Promise<void> {
  const p = parseWaExternalId(externalId); if (!p) throw new WaStaffSendError(409, 'This WhatsApp conversation is not linked to a number.');
  const phone = await loadNumber(orgId, p.phoneRowId);
  const token = phone ? openToken(phone.connection) : null;
  if (!phone || !token || phone.connection.status === 'disconnected') throw new WaStaffSendError(409, 'This WhatsApp number is no longer connected.');
  if (phone.connection.status !== 'connected') throw new WaStaffSendError(409, 'This WhatsApp connection needs attention before it can send. Open WhatsApp settings to fix it.');
  const contact = await prisma.whatsAppContact.findUnique({ where: { phoneRowId_waId: { phoneRowId: phone.id, waId: p.waId } }, select: { lastInboundAt: true } });
  if (!windowOpen(contact?.lastInboundAt)) throw new WaStaffSendError(409, 'The 24-hour window since this customer last wrote has closed, so WhatsApp will not accept a free-form message. Wait for them to write again, or use an approved template (coming soon).');
  try {
    const sent = await sendText(token, phone.phoneNumberId, p.waId, text);
    await prisma.whatsAppMessage.upsert({ where: { phoneRowId_providerMessageId: { phoneRowId: phone.id, providerMessageId: sent.messageId } }, create: { orgId, phoneRowId: phone.id, waId: p.waId, chatId, direction: 'out', providerMessageId: sent.messageId, type: 'text', status: 'queued' }, update: { chatId } });
  } catch (e) {
    if (!(e instanceof WaGraphError)) throw e;
    if (e.kind === 'auth' || e.kind === 'permission') await flagConnection(phone.connection, e).catch(() => {});
    if (e.code === 131047) throw new WaStaffSendError(409, 'WhatsApp says the 24-hour window has closed, so this message was not sent.');
    if (e.code === 131026) throw new WaStaffSendError(409, 'WhatsApp could not deliver to this number (it may not be on WhatsApp). Nothing was sent.');
    if (e.kind === 'auth') throw new WaStaffSendError(409, 'Meta rejected the saved authorization. Reconnect WhatsApp, then send again. Nothing was sent.');
    console.error('[whatsapp-staff] send failed:', redactMeta(e.message).slice(0, 160));
    throw new WaStaffSendError(502, 'WhatsApp did not accept the message. Nothing was sent.', mayHaveGone(e));
  }
}

/**
 * A staff member sends an approved template (allowed at any time, including after the 24-hour window). Returns the text the customer sees, for the transcript.
 * The template must belong to the same WhatsApp account as the number the customer wrote to, be approved by Meta, and use only plain text blanks.
 */
export async function sendStaffTemplate(orgId: string, /** Null when an automation sends it. */ userId: string | null, externalId: string, templateId: unknown, rawParams: unknown, chatId: string): Promise<string> {
  const p = parseWaExternalId(externalId); if (!p) throw new WaStaffSendError(409, 'This WhatsApp conversation is not linked to a number.');
  const phone = await loadNumber(orgId, p.phoneRowId);
  const token = phone ? openToken(phone.connection) : null;
  if (!phone || !token || phone.connection.status === 'disconnected') throw new WaStaffSendError(409, 'This WhatsApp number is no longer connected.');
  if (phone.connection.status !== 'connected') throw new WaStaffSendError(409, 'This WhatsApp connection needs attention before it can send. Open WhatsApp settings to fix it.');
  const t = typeof templateId === 'string' && templateId ? await prisma.whatsAppTemplate.findFirst({ where: { id: templateId, orgId, connectionId: phone.connectionId } }) : null;
  if (!t) throw new WaStaffSendError(404, 'That template was not found for this WhatsApp number.');
  if (t.status !== 'APPROVED') throw new WaStaffSendError(409, 'Meta has not approved that template, so it cannot be sent.');
  const a = analyse(t.category, t.components); if (!a.sendable) throw new WaStaffSendError(409, `That template cannot be sent from here yet. ${a.reason}`);
  let params: string[]; try { params = checkParams(a.variableCount, rawParams); } catch (e) { if (e instanceof WaError) throw new WaStaffSendError(400, e.message); throw e; }
  try {
    const sent = await sendTemplate(token, phone.phoneNumberId, p.waId, t.name, t.language, params);
    await prisma.whatsAppMessage.upsert({ where: { phoneRowId_providerMessageId: { phoneRowId: phone.id, providerMessageId: sent.messageId } }, create: { orgId, phoneRowId: phone.id, waId: p.waId, chatId, direction: 'out', providerMessageId: sent.messageId, type: 'template', templateName: t.name, status: 'queued' }, update: { chatId, type: 'template', templateName: t.name } });
  } catch (e) {
    if (!(e instanceof WaGraphError)) throw e;
    if (e.kind === 'auth' || e.kind === 'permission') await flagConnection(phone.connection, e).catch(() => {});
    if (e.kind === 'auth') throw new WaStaffSendError(409, 'Meta rejected the saved authorization. Reconnect WhatsApp, then send again. Nothing was sent.');
    if (e.code === 132001 || e.code === 132000 || e.code === 132012) throw new WaStaffSendError(409, 'Meta refused the template (it may have changed). Sync templates and try again. Nothing was sent.');
    if (e.code === 131026) throw new WaStaffSendError(409, 'WhatsApp could not deliver to this number (it may not be on WhatsApp). Nothing was sent.');
    console.error('[whatsapp-staff] template send failed:', redactMeta(e.message).slice(0, 160));
    throw new WaStaffSendError(502, 'WhatsApp did not accept the message. Nothing was sent.', mayHaveGone(e));
  }
  if (userId) await recordAuditSafe(prisma, { orgId, actorType: 'user', actorId: userId, action: 'whatsapp.template.sent', targetType: 'whatsapp_number', targetId: phone.id, targetName: t.name, meta: { language: t.language, category: t.category } });
  return render(a.body, params);
}

const mediaOf = (j: unknown): (MediaRef & { size?: number }) | null => { const m = j as Partial<MediaRef & { size: number }> | null; return m && typeof m.id === 'string' && typeof m.kind === 'string' && typeof m.mime === 'string' ? (m as MediaRef & { size?: number }) : null; };

/**
 * A staff member opens a file the customer sent (or one staff sent). The message must be in THIS conversation (same organization, number and customer);
 * the file is fetched from Meta with the account's token and passed straight through: nothing is stored.
 */
export async function fetchStaffMedia(orgId: string, externalId: string, messageId: string): Promise<{ bytes: Uint8Array; mime: string; filename: string; inline: boolean }> {
  const p = parseWaExternalId(externalId); if (!p) throw new WaStaffSendError(409, 'This WhatsApp conversation is not linked to a number.');
  const row = await prisma.whatsAppMessage.findFirst({ where: { id: messageId, orgId, phoneRowId: p.phoneRowId, waId: p.waId } });
  const media = mediaOf(row?.media); if (!row || !media) throw new WaStaffSendError(404, 'That file was not found in this conversation.');
  const phone = await loadNumber(orgId, p.phoneRowId); const token = phone ? openToken(phone.connection) : null;
  if (!phone || !token || phone.connection.status === 'disconnected') throw new WaStaffSendError(409, 'This WhatsApp number is no longer connected, so its files cannot be opened.');
  try {
    const info = await getMediaInfo(token, media.id); const bytes = await downloadMedia(token, info.url);
    const mime = safeMime(info.mime ?? media.mime); const name = safeFilename(media.filename, `${media.kind}-${row.createdAt.toISOString().slice(0, 10)}`);
    return { bytes, mime, filename: name, inline: inlineOk(mime) };
  } catch (e) {
    if (!(e instanceof WaGraphError)) throw e;
    if (e.kind === 'auth') { await flagConnection(phone.connection, e).catch(() => {}); throw new WaStaffSendError(409, 'Meta rejected the saved authorization. Reconnect WhatsApp to open files.'); }
    if (e.status === 413) throw new WaStaffSendError(413, e.message);
    throw new WaStaffSendError(e.status === 404 || e.status === 400 ? 404 : 502, e.status === 404 || e.status === 400 ? 'Meta no longer has that file (it keeps media for a limited time).' : 'Meta did not return the file. Try again in a minute.');
  }
}

/**
 * A staff member sends an image or document. Free-form, so only inside the 24-hour window. The type is checked against the file's own bytes, the file
 * is uploaded to Meta and sent, and nothing is kept by RUNVAX but the details. Returns the line for the transcript.
 */
export async function sendStaffMedia(orgId: string, userId: string, externalId: string, file: { bytes: Uint8Array; mime: string; name: unknown }, captionRaw: unknown, chatId: string): Promise<string> {
  const p = parseWaExternalId(externalId); if (!p) throw new WaStaffSendError(409, 'This WhatsApp conversation is not linked to a number.');
  const phone = await loadNumber(orgId, p.phoneRowId); const token = phone ? openToken(phone.connection) : null;
  if (!phone || !token || phone.connection.status === 'disconnected') throw new WaStaffSendError(409, 'This WhatsApp number is no longer connected.');
  if (phone.connection.status !== 'connected') throw new WaStaffSendError(409, 'This WhatsApp connection needs attention before it can send. Open WhatsApp settings to fix it.');
  const check = checkUpload(file); if (!check.kind) throw new WaStaffSendError(400, check.reason);
  const contact = await prisma.whatsAppContact.findUnique({ where: { phoneRowId_waId: { phoneRowId: phone.id, waId: p.waId } }, select: { lastInboundAt: true } });
  if (!windowOpen(contact?.lastInboundAt)) throw new WaStaffSendError(409, 'The 24-hour window since this customer last wrote has closed, so WhatsApp will not accept a file. Send an approved template to start the conversation again.');
  const filename = safeFilename(file.name, check.kind === 'image' ? 'image' : 'document'); const caption = typeof captionRaw === 'string' ? captionRaw.replace(/<[^>]*>/g, '').trim().slice(0, 1000) : '';
  try {
    const mediaId = await uploadMedia(token, phone.phoneNumberId, { bytes: file.bytes, mime: file.mime, filename });
    const sent = await sendMedia(token, phone.phoneNumberId, p.waId, check.kind, mediaId, { caption: caption || undefined, filename });
    const details: MediaRef & { size: number } = { kind: check.kind, id: mediaId, mime: file.mime, filename, size: file.bytes.length };
    await prisma.whatsAppMessage.upsert({ where: { phoneRowId_providerMessageId: { phoneRowId: phone.id, providerMessageId: sent.messageId } }, create: { orgId, phoneRowId: phone.id, waId: p.waId, chatId, direction: 'out', providerMessageId: sent.messageId, type: check.kind, status: 'queued', media: details as unknown as Prisma.InputJsonValue }, update: { chatId, type: check.kind, media: details as unknown as Prisma.InputJsonValue } });
  } catch (e) {
    if (!(e instanceof WaGraphError)) throw e;
    if (e.kind === 'auth' || e.kind === 'permission') await flagConnection(phone.connection, e).catch(() => {});
    if (e.code === 131047) throw new WaStaffSendError(409, 'WhatsApp says the 24-hour window has closed, so the file was not sent.');
    if (e.code === 131026) throw new WaStaffSendError(409, 'WhatsApp could not deliver to this number (it may not be on WhatsApp). Nothing was sent.');
    if (e.kind === 'auth') throw new WaStaffSendError(409, 'Meta rejected the saved authorization. Reconnect WhatsApp, then send again. Nothing was sent.');
    console.error('[whatsapp-staff] media send failed:', redactMeta(e.message).slice(0, 160));
    throw new WaStaffSendError(502, 'WhatsApp did not accept the file. Nothing was sent.');
  }
  await recordAuditSafe(prisma, { orgId, actorType: 'user', actorId: userId, action: 'whatsapp.media.sent', targetType: 'whatsapp_number', targetId: phone.id, targetName: phone.displayPhone ?? undefined, meta: { kind: check.kind, mime: file.mime, bytes: file.bytes.length } });
  return caption ? `Sent file: ${filename} (${caption})` : `Sent file: ${filename}`;
}

/** What the conversation screen shows about the WhatsApp side: who, from which number, whether a reply can be sent right now, and the latest delivery state. */
export async function whatsappInfo(orgId: string, externalId: string | null | undefined, chatId: string | null | undefined) {
  const p = parseWaExternalId(externalId); if (!p) return null;
  const phone = await loadNumber(orgId, p.phoneRowId).catch(() => null);
  const row = phone ?? (await prisma.whatsAppPhoneNumber.findFirst({ where: { id: p.phoneRowId, orgId }, include: { connection: true } }));
  if (!row) return null;
  const [contact, failed, last] = await Promise.all([
    prisma.whatsAppContact.findUnique({ where: { phoneRowId_waId: { phoneRowId: row.id, waId: p.waId } }, select: { profileName: true, lastInboundAt: true } }),
    chatId ? prisma.whatsAppMessage.findMany({ where: { orgId, phoneRowId: row.id, waId: p.waId, direction: 'out', status: 'failed' }, orderBy: { createdAt: 'desc' }, take: 3, select: { failedAt: true, errorTitle: true } }) : Promise.resolve([]),
    prisma.whatsAppMessage.findFirst({ where: { orgId, phoneRowId: row.id, waId: p.waId, direction: 'out' }, orderBy: { createdAt: 'desc' }, select: { status: true } }),
  ]);
  const files = await prisma.whatsAppMessage.findMany({ where: { orgId, phoneRowId: row.id, waId: p.waId, NOT: { media: { equals: PrismaNs.DbNull } } }, orderBy: { createdAt: 'desc' }, take: 20, select: { id: true, direction: true, createdAt: true, media: true } });
  const closes = windowClosesAt(contact?.lastInboundAt);
  return {
    number: { display: row.displayPhone ?? row.phoneNumberId, verifiedName: row.verifiedName, connected: !row.liveKey ? false : row.connection.status === 'connected' },
    person: { phone: `+${p.waId}`, name: contact?.profileName ?? '' },
    window: { open: windowOpen(contact?.lastInboundAt), closesAt: closes ? closes.toISOString() : null },
    lastOutbound: last?.status ?? null,
    files: files.map((f) => ({ id: f.id, direction: f.direction === 'in' ? 'customer' : 'staff', at: f.createdAt.toISOString(), media: mediaOf(f.media) })).filter((f) => f.media).map((f) => ({ id: f.id, direction: f.direction, at: f.at, kind: f.media!.kind, filename: f.media!.filename ?? null, mime: f.media!.mime })),
    undelivered: failed.map((f) => ({ at: (f.failedAt ?? new Date()).toISOString(), reason: f.errorTitle })),
  };
}
