/**
 * Erase a customer for good: everything this product holds about the person, in one transaction, leaving only the do-not-contact hashes and an audit
 * line without their name. Only the owner can do it, after seeing what will go and typing the customer's name.
 *
 * The owner may also switch on automatic erasing of archived customers after KEEP_DAYS. It is off until they do, and nobody is erased until they have been
 * archived for that long since it was switched on.
 *
 * Not touched, because it is not ours or not about the person: the company record, what is in the business's own mailbox, WhatsApp or Telegram, anonymous
 * form statistics, and database backups until they expire. Sales, payments, invoices and receipts are financial records the business has to keep: they stay,
 * with the name they were made out to, no longer linked to a customer. Portal access, portal messages and files go.
 */
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { recordAudit } from '@/lib/audit/service';
import { forgetAnswers } from '@/lib/mcp/idempotency';
import { parseWaExternalId } from '@/lib/whatsapp/crm';
import { parseTgExternalId } from '@/lib/telegram/crm';
import { changeCapabilities } from './capabilities';
import { contactByIdentity } from './identities';
import { detailsOf, keepOut, type Detail } from './doNotContact';
import { normPhone } from './normalize';
import { CrmError, defaultCountry, type Actor } from './service';

export const KEEP_DAYS = 30;
const DAY = 86_400_000;
type Tx = Prisma.TransactionClient;
type Db = Tx | typeof prisma;

const ownerOnly = (a: Actor) => { if (a.role !== 'owner') throw new CrmError(403, 'Only the owner can erase customers for good.'); };
export const labelOf = (c: { name: string | null; email: string | null; phone: string | null }) => (c.name || c.email || c.phone || 'Unnamed').trim();
const same = (x: unknown, y: string) => typeof x === 'string' && x.replace(/\s+/g, ' ').trim().toLowerCase() === y.replace(/\s+/g, ' ').trim().toLowerCase();

/** Everything that belongs to this person, by id. Used for the preview and for the erase itself, so they cannot disagree. */
async function collect(db: Db, orgId: string, contactId: string) {
  // Records merged into this one still hold the person's old details.
  const ids = [contactId];
  for (let from = ids; from.length && ids.length < 500;) { from = (await db.crmContact.findMany({ where: { orgId, mergedIntoId: { in: from }, id: { notIn: ids } }, select: { id: true } })).map((c) => c.id); ids.push(...from); }
  const mine = { orgId, contactId: { in: ids } };
  const [people, identities, convs, appts, leads, deals, tasks, notes, runs, sales, files, waLinked, tgLinked, org, country] = await Promise.all([
    db.crmContact.findMany({ where: { orgId, id: { in: ids } }, select: { email: true, phone: true } }),
    db.crmContactIdentity.findMany({ where: mine, select: { kind: true, value: true } }),
    db.crmConversation.findMany({ where: mine, select: { id: true, chatId: true } }),
    db.crmAppointment.findMany({ where: mine, select: { id: true, startsAt: true, status: true, gcalCalendarId: true } }),
    db.crmLead.findMany({ where: mine, select: { id: true } }),
    db.crmOpportunity.findMany({ where: mine, select: { id: true } }),
    db.crmContactTask.findMany({ where: mine, select: { id: true } }),
    db.crmInteraction.count({ where: mine }),
    db.crmAutomationRun.findMany({ where: mine, select: { id: true } }),
    db.crmSale.count({ where: mine }), db.crmFile.count({ where: { ...mine, deletedAt: null, kind: { in: ['customer', 'sale'] } } }),
    db.whatsAppContact.findMany({ where: { orgId, crmContactId: { in: ids } }, select: { phoneRowId: true, waId: true } }),
    db.telegramContact.findMany({ where: { orgId, crmContactId: { in: ids } }, select: { botId: true, telegramUserId: true } }),
    db.organization.findUnique({ where: { id: orgId }, select: { legacyOwnerUserId: true } }),
    defaultCountry(orgId),
  ]);
  const chatIds = convs.map((c) => c.chatId);
  const chats = await db.customAgentChat.findMany({ where: { id: { in: chatIds }, agent: { orgId } }, select: { id: true, externalId: true } });

  // A number or account that is now linked to somebody else is theirs.
  const wa = new Map(waLinked.map((w) => [`${w.phoneRowId}:${w.waId}`, w])), tg = new Map(tgLinked.map((t) => [`${t.botId}:${t.telegramUserId}`, t]));
  for (const c of chats) {
    const w = parseWaExternalId(c.externalId), t = parseTgExternalId(c.externalId);
    if (w && !wa.has(`${w.phoneRowId}:${w.waId}`) && !(await db.whatsAppContact.count({ where: { ...w, crmContactId: { not: null } } }))) wa.set(`${w.phoneRowId}:${w.waId}`, w);
    if (t && !tg.has(`${t.botId}:${t.chatId}`) && !(await db.telegramContact.count({ where: { botId: t.botId, telegramUserId: t.chatId, crmContactId: { not: null } } }))) tg.set(`${t.botId}:${t.chatId}`, { botId: t.botId, telegramUserId: t.chatId });
  }

  // The same goes for an email or phone that was moved to another contact.
  const details: Detail[] = [];
  for (const d of detailsOf([...people.map((p) => p.email), ...identities.filter((i) => i.kind === 'email').map((i) => i.value)], [...people.map((p) => p.phone), ...identities.filter((i) => i.kind === 'phone').map((i) => i.value)], country)) {
    const has = await contactByIdentity(orgId, d.kind, d.norm, db);
    if (!has || ids.includes(has.id)) details.push(d);
  }
  const emails = details.filter((d) => d.kind === 'email').map((d) => d.norm);
  const owner = org?.legacyOwnerUserId;
  const outreach = emails.length ? (await db.outreachLead.findMany({ where: { email: { in: emails }, OR: [{ orgId }, { campaign: { orgId } }, ...(owner ? [{ orgId: null, userId: owner, campaign: { orgId: null } }] : [])] }, select: { id: true } })).map((l) => l.id) : [];
  // List entries keep a phone as it was typed, so that is how it is looked for.
  const typed = [...people.map((p) => p.phone), ...identities.filter((i) => i.kind === 'phone').map((i) => i.value)].filter((p): p is string => !!p && details.some((d) => d.kind === 'phone' && d.norm === normPhone(p, country)));
  const listed = emails.length || typed.length ? (await db.leadListItem.findMany({ where: { orgId, OR: [{ email: { in: emails } }, { kind: 'person', phone: { in: typed } }] }, select: { id: true, kind: true } })) : [];
  return { ids, details, emails, convs, chatIds, appts, leads: leads.map((l) => l.id), deals: deals.map((d) => d.id), tasks: tasks.map((t) => t.id), notes, runs: runs.map((r) => r.id), sales, files, wa: Array.from(wa.values()), tg: Array.from(tg.values()), outreach, listed };
}
type Found = Awaited<ReturnType<typeof collect>>;
const upcoming = (f: Found) => f.appts.filter((x) => x.startsAt && x.startsAt > new Date() && ['confirmed', 'pending_confirmation', 'requested'].includes(x.status)).length;
const counts = (f: Found) => ({ enquiries: f.leads.length, notes: f.notes, conversations: f.convs.length, appointments: f.appts.length, tasks: f.tasks.length, opportunities: f.deals.length, automations: f.runs.length, files: f.files, campaignContacts: f.outreach.length, listEntries: f.listed.length });

export async function erasePreview(a: Actor, contactId: string) {
  ownerOnly(a);
  const c = await prisma.crmContact.findFirst({ where: { id: contactId, orgId: a.orgId, mergedIntoId: null }, select: { id: true, name: true, email: true, phone: true } });
  if (!c) throw new CrmError(404, 'Contact not found');
  const f = await collect(prisma, a.orgId, contactId);
  return { label: labelOf(c), counts: counts(f), kept: f.sales, upcoming: upcoming(f), googleEvents: f.appts.filter((x) => x.gcalCalendarId).length };
}

/** Long lists are worked in pieces, so one very busy customer does not make a statement the database refuses. */
async function each(ids: string[], fn: (part: string[]) => Promise<unknown>) { for (let i = 0; i < ids.length; i += 1000) await fn(ids.slice(i, i + 1000)); }

async function remove(tx: Tx, orgId: string, f: Found) {
  const { ids } = f, chat = { chatId: { in: f.chatIds } };
  await keepOut(tx, orgId, f.details);
  if (f.wa.length || f.chatIds.length) {
    const numbers = new Map((await tx.whatsAppPhoneNumber.findMany({ where: { orgId, id: { in: f.wa.map((w) => w.phoneRowId) } }, select: { id: true, phoneNumberId: true } })).map((n) => [n.id, n.phoneNumberId]));
    await tx.whatsAppMessage.deleteMany({ where: { orgId, OR: [chat, ...f.wa] } });
    for (const w of f.wa) {
      if (numbers.has(w.phoneRowId)) await tx.whatsAppEvent.deleteMany({ where: { phoneNumberId: numbers.get(w.phoneRowId)!, waId: w.waId } });
      await tx.whatsAppContact.deleteMany({ where: { orgId, ...w } });
    }
  }
  for (const t of f.tg) {
    await tx.telegramUpdate.deleteMany({ where: { botId: t.botId, bot: { orgId }, chatId: t.telegramUserId } });
    // Telegram gives no email or phone to remember them by, so only its number for them is kept, marked as wanting no automatic messages.
    await tx.telegramContact.updateMany({ where: { orgId, ...t }, data: { username: null, firstName: null, lastName: null, languageCode: null, crmContactId: null, optedOutAt: new Date() } });
  }
  await tx.crmBookingAttempt.deleteMany({ where: { orgId, OR: [{ contactId: { in: ids } }, chat] } });
  await tx.crmConversation.deleteMany({ where: { orgId, id: { in: f.convs.map((c) => c.id) } } });
  await tx.customAgentChat.deleteMany({ where: { id: { in: f.chatIds }, agent: { orgId } } });
  await tx.crmAutomationSend.deleteMany({ where: { orgId, contactId: { in: ids } } });
  await tx.crmAutomationRun.deleteMany({ where: { orgId, contactId: { in: ids } } });
  await tx.crmAppointment.deleteMany({ where: { orgId, contactId: { in: ids } } });
  await tx.crmDuplicate.deleteMany({ where: { orgId, OR: [{ aId: { in: ids } }, { bId: { in: ids } }] } });
  const pages = [...ids.map((x) => `/crm/contacts/${x}`), ...f.convs.map((x) => `/crm/conversations/${x.id}`), ...f.appts.map((x) => `/crm/appointments/${x.id}`), ...f.deals.map((x) => `/crm/pipeline/${x}`), ...ids.map((x) => `/crm/appointments?contact=${x}`)];
  await each(pages, (href) => tx.crmNotification.deleteMany({ where: { orgId, href: { in: href } } }));
  // Campaigns and saved lists hold the same person. A business entry stays, without this address.
  await each(f.outreach, async (part) => { await tx.campaignLog.deleteMany({ where: { leadId: { in: part } } }); await tx.outreachLead.deleteMany({ where: { id: { in: part } } }); });
  await each(f.listed.map((l) => l.id), async (part) => {
    await tx.enrichmentItem.updateMany({ where: { orgId, itemId: { in: part } }, data: { result: Prisma.DbNull } });
    await tx.leadListItem.deleteMany({ where: { orgId, id: { in: part }, kind: 'person' } });
    await tx.leadListItem.updateMany({ where: { orgId, id: { in: part } }, data: { email: null, emailStatus: null, emailBasis: null } });
  });
  await tx.crmPortalAccess.deleteMany({ where: { orgId, contactId: { in: ids } } });
  await tx.crmPortalInvite.deleteMany({ where: { orgId, contactId: { in: ids } } });
  await tx.crmPortalMessage.deleteMany({ where: { orgId, contactId: { in: ids } } });
  await tx.crmCustomerNotice.deleteMany({ where: { orgId, contactId: { in: ids } } });
  await tx.crmFile.deleteMany({ where: { orgId, contactId: { in: ids }, kind: { in: ['customer', 'sale'] } } });
  await tx.crmFile.updateMany({ where: { orgId, contactId: { in: ids } }, data: { contactId: null, shared: false } });
  await tx.crmSale.updateMany({ where: { orgId, contactId: { in: ids } }, data: { contactId: null, notes: null } });
  await forgetAnswers(tx, orgId);
  // The activity log keeps what was done, not who it was done to.
  await each([...ids, ...f.leads, ...f.deals, ...f.tasks, ...f.convs.map((c) => c.id), ...f.appts.map((x) => x.id)], (part) => tx.orgAuditLog.updateMany({ where: { orgId, targetId: { in: part }, targetName: { not: null } }, data: { targetName: null } }));
  // Enquiries, history, tasks, opportunities, companies, further emails and suggestions go with the contact.
  await tx.crmContact.deleteMany({ where: { orgId, id: { in: ids } } });
}

export interface Erased { googleLeft: number; counts: ReturnType<typeof counts> }

async function erase(orgId: string, contactId: string, by: { userId: string | null }, still: Prisma.CrmContactWhereInput): Promise<Erased | null> {
  // Google first: once the appointment is gone here, nothing knows which event was theirs. If Google does not answer, the person is told how many are left.
  const events = await prisma.crmAppointment.findMany({ where: { orgId, gcalCalendarId: { not: null }, OR: [{ contactId }, { contactId: { in: (await prisma.crmContact.findMany({ where: { orgId, mergedIntoId: contactId }, select: { id: true } })).map((c) => c.id) } }] }, select: { id: true, gcalCalendarId: true } });
  if (!(await prisma.crmContact.count({ where: { id: contactId, orgId, mergedIntoId: null, ...still } }))) return null;
  const googleLeft = events.length ? await (await import('../scheduling/gcal')).removeEvents(orgId, events.map((e) => ({ id: e.id, calendarId: e.gcalCalendarId! }))) : 0;
  return prisma.$transaction(async (tx) => {
    // Held until the end, so a restore or a new enquiry waits rather than landing on a half-erased record.
    await tx.$queryRaw`SELECT id FROM CrmContact WHERE id = ${contactId} AND orgId = ${orgId} FOR UPDATE`;
    if (!(await tx.crmContact.count({ where: { id: contactId, orgId, mergedIntoId: null, ...still } }))) return null;
    const f = await collect(tx, orgId, contactId), n = counts(f);
    await remove(tx, orgId, f);
    await recordAudit(tx, { orgId, actorType: by.userId ? 'user' : 'system', actorId: by.userId, action: 'crm.contact.erased', targetType: 'crm_contact', targetId: contactId, meta: { ...n, googleLeft, automatic: !by.userId } });
    return { googleLeft, counts: n };
  }, { timeout: 50_000, maxWait: 10_000 });
}

export async function eraseContact(a: Actor, contactId: string, confirm: unknown): Promise<Erased> {
  ownerOnly(a);
  const c = await prisma.crmContact.findFirst({ where: { id: contactId, orgId: a.orgId, mergedIntoId: null }, select: { name: true, email: true, phone: true } });
  if (!c) throw new CrmError(404, 'Contact not found');
  if (!same(confirm, labelOf(c))) throw new CrmError(400, `Type ${labelOf(c)} to confirm.`);
  const r = await erase(a.orgId, contactId, { userId: a.userId }, {});
  if (!r) throw new CrmError(404, 'Contact not found');
  return r;
}

// ── Automatic erasing of archived customers ──────────────────────────────────────────────────────────────────────────

const autoOf = (caps: unknown): Date | null => { const r = (caps as { autoErase?: { since?: unknown } } | null)?.autoErase; const d = r && typeof r.since === 'string' ? new Date(r.since) : null; return d && !isNaN(d.getTime()) ? d : null; };
const archived = { mergedIntoId: null, deletedAt: { not: null } };

export async function getAutoErase(a: Actor) {
  const p = await prisma.crmProfile.findUnique({ where: { orgId: a.orgId }, select: { capabilities: true } }), since = autoOf(p?.capabilities);
  return { on: !!since, since, days: KEEP_DAYS, archived: await prisma.crmContact.count({ where: { orgId: a.orgId, ...archived } }), canChange: a.role === 'owner' };
}
export async function setAutoErase(a: Actor, on: boolean) {
  if (a.role !== 'owner') throw new CrmError(403, 'Only the owner can change this.');
  // Switching it on again when it is already on must not restart the clock.
  await changeCapabilities(a.orgId, ({ autoErase: was, ...rest }) => (on ? { ...rest, autoErase: autoOf({ autoErase: was }) ? was : { since: new Date().toISOString(), by: a.userId } } : rest) as Prisma.InputJsonObject);
  return getAutoErase(a);
}

/** The periodic pass. A customer is erased KEEP_DAYS after they were archived or this was switched on, whichever is later. */
export async function sweepErasures(until: number, now = new Date()): Promise<number> {
  const cut = new Date(now.getTime() - KEEP_DAYS * DAY);
  const orgs = (await prisma.crmProfile.findMany({ where: { capabilities: { path: '$.autoErase.since', not: Prisma.AnyNull } }, select: { orgId: true, capabilities: true } })).filter((p) => { const s = autoOf(p.capabilities); return s && s < cut; });
  let n = 0;
  for (const { orgId } of orgs) {
    const rows = await prisma.crmContact.findMany({ where: { orgId, mergedIntoId: null, deletedAt: { lt: cut } }, orderBy: { deletedAt: 'asc' }, take: 50, select: { id: true } });
    for (const { id } of rows) {
      if (Date.now() > until) return n;
      const r = await erase(orgId, id, { userId: null }, { deletedAt: { lt: cut } }).catch((e) => { console.error('[crm-erase]', e instanceof Error ? e.message.slice(0, 160) : 'error'); return null; });
      if (r) n++;
    }
  }
  return n;
}
