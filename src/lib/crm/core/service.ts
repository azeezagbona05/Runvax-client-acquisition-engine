import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { atLeast, type Role } from '@/lib/org/roles';
import { todayBounds } from './today';
import { contactByIdentity, moveIdentities } from './identities';
import { notify, notifyAssigned } from './notify';
import { keptOut } from './doNotContact';
import type { Access } from '../sales/access';
import {
  normEmail, normPhone, normName, cleanText, cleanTags, domainOf, validateCustom, isSource, isLeadStatus, isQualification, isPriority,
  OPEN_LEAD_STATUSES, type FieldDef,
} from './normalize';

/** Who is acting, inside which organization. Every query below is filtered by `orgId`: there is no way to read across organizations. */
export interface Actor { orgId: string; userId: string; role: Role; /** Their sales role, resolved on the server. Without it the organization role alone decides. */ access?: Access }
export const canSeeAll = (a: Actor) => (a.access ? a.access.scope === 'all' : atLeast(a.role, 'manager'));
/** Whose records someone who does not see everything works with: their own and, for a team lead, their team's. */
export const teamOf = (a: Actor): string[] => a.access?.team ?? [a.userId];
/** For any table with an assigneeId: theirs, their team's and, unless the organization keeps those to managers, the ones nobody has. */
export const assignedToThem = (a: Actor): { assigneeId: null | { in: string[] } }[] => [...(a.access?.unassigned === false ? [] : [{ assigneeId: null }]), { assigneeId: { in: teamOf(a) } }];
/** May this person give work to that one? Anybody, for those who see everything; otherwise themselves and their own team. */
export const mayAssignTo = (a: Actor, userId: string) => canSeeAll(a) || teamOf(a).includes(userId);
export const canWrite = (a: Actor) => a.role !== 'viewer';
/**
 * Agents and viewers see contacts assigned to them or to nobody, and any contact with a lead assigned to them (a manager can give someone an enquiry
 * without moving the whole customer). Managers and above see everything. The one rule for the whole CRM: use it rather than repeating it.
 */
export const visibleContacts = (a: Actor): { OR?: Prisma.CrmContactWhereInput[] } => (canSeeAll(a) ? {} : { OR: [...assignedToThem(a), { leads: { some: { assigneeId: { in: teamOf(a) }, deletedAt: null } } }] });
const visible = visibleContacts;
/** Where unassigned records are kept to managers, what somebody adds themselves becomes theirs; otherwise it would vanish from their own list. */
export async function keepMine(a: Actor, contactId: string, leadId?: string | null) {
  if (canSeeAll(a) || a.access?.unassigned !== false) return;
  await prisma.crmContact.updateMany({ where: { id: contactId, orgId: a.orgId, assigneeId: null }, data: { assigneeId: a.userId } });
  if (leadId) await prisma.crmLead.updateMany({ where: { id: leadId, orgId: a.orgId, assigneeId: null }, data: { assigneeId: a.userId } });
}
/** The same rule for one contact already in hand. */
export const maySeeContact = async (a: Actor, contactId: string) => canSeeAll(a) || !!(await prisma.crmContact.findFirst({ where: { id: contactId, orgId: a.orgId, ...visibleContacts(a) }, select: { id: true } }));

const SOURCE_NAME: Record<string, string> = { ai_receptionist: 'the AI Receptionist', website_form: 'a website form', website_chat: 'website chat', prospecting: 'prospecting', campaign: 'a campaign', whatsapp: 'WhatsApp', manual: 'manual entry', referral: 'a referral', integration: 'an integration' };
export class CrmError extends Error { constructor(public status: number, message: string, /** For a screen that offers a way round, such as "record it anyway". */ public code?: string) { super(message); } }
const isUnique = (e: unknown) => e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002';

export async function customDefs(orgId: string, entity: 'contact' | 'lead' | 'company', db: Prisma.TransactionClient | typeof prisma = prisma): Promise<FieldDef[]> {
  return db.crmCustomField.findMany({ where: { orgId, entity }, orderBy: { position: 'asc' }, select: { key: true, label: true, type: true, options: true, required: true } });
}

/** The country code this organization's local phone numbers belong to. Always pass it to normPhone, or one person gets two identities. */
export async function defaultCountry(orgId: string): Promise<string> {
  const p = await prisma.crmProfile.findUnique({ where: { orgId }, select: { capabilities: true } });
  const c = (p?.capabilities as { defaultCountryCode?: unknown } | null)?.defaultCountryCode;
  return typeof c === 'string' && /^\d{1,3}$/.test(c) ? c : '234';
}

export async function logInteraction(db: Prisma.TransactionClient | typeof prisma, a: { orgId: string; contactId: string; leadId?: string | null; kind: string; summary: string; body?: string | null; actorId?: string | null; refType?: string; refId?: string; at?: Date }) {
  const at = a.at ?? new Date();
  await db.crmInteraction.create({ data: { orgId: a.orgId, contactId: a.contactId, leadId: a.leadId ?? null, kind: a.kind, summary: a.summary.slice(0, 600), body: a.body ?? null, actorId: a.actorId ?? null, refType: a.refType, refId: a.refId, occurredAt: at } });
  // Only ever moves forward, so adding older history does not make a contact look stale.
  if (a.kind !== 'merge') await db.crmContact.updateMany({ where: { id: a.contactId, OR: [{ lastInteractionAt: null }, { lastInteractionAt: { lt: at } }] }, data: { lastInteractionAt: at } });
  // Dealing with the customer counts for their open enquiries too, so "gone quiet" follow-ups never chase someone being looked after.
  if (!NOT_CONTACT.includes(a.kind)) await db.crmLead.updateMany({ where: { orgId: a.orgId, contactId: a.contactId, status: { in: [...OPEN_LEAD_STATUSES] }, OR: [{ lastInteractionAt: null }, { lastInteractionAt: { lt: at } }] }, data: { lastInteractionAt: at } });
}
/** Timeline entries that are not somebody dealing with the customer. */
const NOT_CONTACT = ['merge', 'system', 'automation'];

// ── Identity ─────────────────────────────────────────────────────────────────────────────────────────────────────────

export interface Identity {
  name?: unknown; email?: unknown; phone?: unknown; source?: string; actorId?: string | null;
  /** A phone number the channel itself proved is theirs (WhatsApp), as opposed to one they typed. */
  verifiedPhone?: string | null;
  /** The chat or form this came from. Someone may add to the record their own chat created. */
  ref?: string | null;
}

/**
 * Knowing somebody's email does not make you them. Unless a team member is doing it, a further email or phone is added to an existing record only when the
 * channel proved who is writing, or the record was created by this very chat. Otherwise the new detail is shown to the team, who can add it.
 */
async function mayAttach(orgId: string, id: Identity, hit: { id: string; createdAt: Date; createdById: string | null; source: string | null }, byPhone: boolean): Promise<boolean> {
  if (id.actorId) return true;
  if (id.verifiedPhone && byPhone && normPhone(id.verifiedPhone, await defaultCountry(orgId)) === normPhone(id.phone, await defaultCountry(orgId))) return true;
  if (!id.ref || hit.createdById || !hit.source) return false;
  const first = await prisma.crmLead.findFirst({ where: { orgId, contactId: hit.id }, orderBy: { createdAt: 'asc' }, select: { sourceRef: true, source: true, createdAt: true } });
  return first?.sourceRef === id.ref && first.source === hit.source && first.createdAt.getTime() - hit.createdAt.getTime() < 60_000;
}

/**
 * Find the organization's contact for this person, or create one. Matching is on normalised email, then normalised phone. A match NEVER overwrites
 * what is already on the record (blanks are filled). If email and phone point at two different contacts, the email match wins and the pair is
 * queued for a human to decide: it is never merged automatically. A same-name-only match is queued too. Safe under concurrent calls: the
 * unique keys decide, and the loser re-reads the winner's row.
 */
export async function resolveContact(orgId: string, id: Identity): Promise<{ contact: { id: string }; created: boolean }> {
  const email = normEmail(id.email);
  const phone = normPhone(id.phone, await defaultCountry(orgId));
  const name = cleanText(id.name, 200);
  if (!email && !phone && !name) throw new CrmError(400, 'A name, email or phone is needed.');
  if (!email && !phone) {
    // Anonymous (name only): we cannot match safely, so we always create a new record, and flag possible duplicates by name.
    return createContact(orgId, { name, source: id.source, actorId: id.actorId });
  }
  for (let attempt = 0; attempt < 3; attempt++) {
    const byEmail = email ? await contactByIdentity(orgId, 'email', email) : null;
    const byPhone = phone ? await contactByIdentity(orgId, 'phone', phone) : null;
    const hit = byEmail ?? byPhone;
    if (hit) {
      const patch: Prisma.CrmContactUpdateInput = {};
      // Someone who was archived and gets in touch again must be visible again, or their enquiry would land where nobody looks.
      if (hit.deletedAt && !hit.mergedIntoId) { patch.deletedAt = null; await logInteraction(prisma, { orgId, contactId: hit.id, kind: 'system', summary: 'Restored from the archive: they got in touch again' }); }
      if (!hit.name && name) patch.name = name;
      const extra = !hit.emailNorm && email && !byEmail ? 'email' : !hit.phoneNorm && phone && !byPhone ? 'phone' : null;
      if (extra && await mayAttach(orgId, id, hit, !byEmail && !!byPhone)) {
        if (extra === 'email') { patch.email = String(id.email).trim().slice(0, 190); patch.emailNorm = email; } else { patch.phone = String(id.phone).trim().slice(0, 40); patch.phoneNorm = phone; }
      } else if (extra) await noteUnconfirmed(orgId, hit.id, extra, extra === 'email' ? email! : phone!);
      if (Object.keys(patch).length) await prisma.crmContact.update({ where: { id: hit.id }, data: patch }).catch((e) => { if (!isUnique(e)) throw e; });
      if (byEmail && byPhone && byEmail.id !== byPhone.id) await queueDuplicate(orgId, byEmail.id, byPhone.id, 'email_phone_conflict');
      return { contact: { id: hit.id }, created: false };
    }
    try { return await createContact(orgId, { name, email, phone, rawEmail: id.email, rawPhone: id.phone, source: id.source, actorId: id.actorId }); }
    catch (e) { if (!isUnique(e)) throw e; /* someone created it first: loop and re-read */ }
  }
  throw new CrmError(409, 'Could not resolve the contact; please retry.');
}

async function createContact(orgId: string, v: { name: string | null; email?: string | null; phone?: string | null; rawEmail?: unknown; rawPhone?: unknown; source?: string; actorId?: string | null }) {
  // Someone erased earlier is a new customer when they come back, but gets nothing automatic until they say so.
  const known = await keptOut(orgId, [...(v.email ? [{ kind: 'email' as const, norm: v.email }] : []), ...(v.phone ? [{ kind: 'phone' as const, norm: v.phone }] : [])]);
  const off = known.length ? new Date() : null;
  const c = await prisma.crmContact.create({
    data: {
      emailOptOutAt: off, whatsappOptOutAt: off, telegramOptOutAt: off,
      orgId, name: v.name, email: v.email ? String(v.rawEmail).trim().slice(0, 190) : null, emailNorm: v.email ?? null,
      phone: v.phone ? String(v.rawPhone).trim().slice(0, 40) : null, phoneNorm: v.phone ?? null,
      source: v.source && isSource(v.source) ? v.source : null, createdById: v.actorId ?? null,
    },
  });
  if (off) await logInteraction(prisma, { orgId, contactId: c.id, kind: 'optout', summary: 'Automatic messages are off: this person was erased from your records before. Switch them on only if they ask to hear from you.' });
  if (v.name) {
    const same = await prisma.crmContact.findFirst({ where: { orgId, id: { not: c.id }, deletedAt: null, mergedIntoId: null, name: v.name }, select: { id: true } });
    if (same) await queueDuplicate(orgId, same.id, c.id, 'same_name');
  }
  return { contact: { id: c.id }, created: true };
}

/** Shown to the team once: a detail someone gave that nothing proves belongs to this customer. */
export async function noteUnconfirmed(orgId: string, contactId: string, kind: 'email' | 'phone', value: string) {
  const summary = `Someone using this customer's details also gave the ${kind === 'email' ? 'email address' : 'phone number'} ${kind === 'phone' ? '+' : ''}${value}. It was not added: check with the customer first.`;
  if (!(await prisma.crmInteraction.findFirst({ where: { orgId, contactId, kind: 'system', summary }, select: { id: true } }))) await logInteraction(prisma, { orgId, contactId, kind: 'system', summary });
}

export async function queueDuplicate(orgId: string, x: string, y: string, reason: string) {
  const [aId, bId] = x < y ? [x, y] : [y, x];
  await prisma.crmDuplicate.upsert({ where: { orgId_aId_bId: { orgId, aId, bId } }, create: { orgId, aId, bId, reason }, update: {} });
}

// ── Enquiries (leads) ────────────────────────────────────────────────────────────────────────────────────────────────

export interface EnquiryInput extends Identity {
  source?: string; sourceRef?: string | null; service?: unknown; summary?: unknown; priority?: unknown; qualification?: unknown; assigneeId?: string | null;
  tags?: unknown; company?: unknown; custom?: unknown; message?: unknown;
  /** Record it without starting any "new lead" automation. */
  quiet?: boolean;
  /** The sourceRef is a chat that never ends (WhatsApp, Telegram, a returning website visitor): writing again well after the last enquiry was closed is a new enquiry. */
  continuing?: boolean;
}
/** How long after an enquiry is closed a new message in the same chat still belongs to it ("thanks!"). */
export const REOPEN_AFTER_MS = 24 * 3_600_000;

/**
 * Record that a person enquired. One CONTACT per person; and if that person already has an open enquiry we add to its timeline instead of opening
 * another lead, so the same person messaging the receptionist five times is one lead with five interactions. A sourceRef (chat id, form id) makes
 * the call idempotent: sending the same one twice returns the same lead.
 */
export async function recordEnquiry(orgId: string, a: EnquiryInput & { actorId?: string | null }) {
  const source = a.source && isSource(a.source) ? a.source : 'manual';
  let sourceRef = cleanText(a.sourceRef, 120);
  const defs = { contact: await customDefs(orgId, 'contact'), lead: await customDefs(orgId, 'lead') };
  const leadCustom = validateCustom(defs.lead, a.custom);
  if (leadCustom.errors.length) throw new CrmError(400, leadCustom.errors.join('; '));

  if (sourceRef) {
    // Later enquiries from one chat are kept as ref#2, ref#3...
    const past = a.continuing ? await prisma.crmLead.findMany({ where: { orgId, source, OR: [{ sourceRef }, { sourceRef: { startsWith: `${sourceRef}#` } }] }, orderBy: { createdAt: 'desc' } }) : [];
    const existing = a.continuing ? past[0] ?? null : await prisma.crmLead.findUnique({ where: { orgId_source_sourceRef: { orgId, source, sourceRef } } });
    const open = !!existing && (OPEN_LEAD_STATUSES as readonly string[]).includes(existing.status);
    if (existing && a.continuing && !a.quiet && !open && Date.now() - Math.max(+existing.updatedAt, +(existing.convertedAt ?? 0)) > REOPEN_AFTER_MS) sourceRef = `${sourceRef}#${past.length + 1}`;
    else if (existing) {
      if (open) {
        // What they need often comes out after the first message. Blanks are filled; nothing a person wrote is replaced.
        const fill: Prisma.CrmLeadUpdateInput = {};
        if (!existing.service && cleanText(a.service, 160)) fill.service = cleanText(a.service, 160);
        if (!existing.summary && cleanText(a.summary, 600)) fill.summary = cleanText(a.summary, 600);
        if (!a.quiet) fill.lastInteractionAt = new Date();
        if (Object.keys(fill).length) await prisma.crmLead.update({ where: { id: existing.id }, data: fill });
      }
      if (!a.quiet) await prisma.crmContact.updateMany({ where: { id: existing.contactId, orgId }, data: { lastInteractionAt: new Date() } });
      const company = cleanText(a.company, 200);
      if (company && !(await prisma.crmContactCompany.count({ where: { contactId: existing.contactId } }))) await linkCompany(orgId, existing.contactId, { name: company });
      if (a.message) await logInteraction(prisma, { orgId, contactId: existing.contactId, leadId: existing.id, kind: 'chat', summary: String(a.message).slice(0, 300), actorId: a.actorId });
      await resolveContact(orgId, { name: a.name, email: a.email, phone: a.phone, source, actorId: a.actorId, verifiedPhone: a.verifiedPhone, ref: cleanText(a.sourceRef, 120) }).catch(() => null);
      return { leadId: existing.id, contactId: existing.contactId, createdContact: false, createdLead: false };
    }
  }
  const { contact, created } = await resolveContact(orgId, { name: a.name, email: a.email, phone: a.phone, source, actorId: a.actorId, verifiedPhone: a.verifiedPhone, ref: cleanText(a.sourceRef, 120) });
  const tags = cleanTags(a.tags);
  if (tags.length) {
    const cur = await prisma.crmContact.findUnique({ where: { id: contact.id }, select: { tags: true } });
    const merged = cleanTags([...(Array.isArray(cur?.tags) ? (cur!.tags as string[]) : []), ...tags]);
    await prisma.crmContact.update({ where: { id: contact.id }, data: { tags: merged } });
  }
  const companyName = cleanText(a.company, 200);
  if (companyName) await linkCompany(orgId, contact.id, { name: companyName });

  const open = await prisma.crmLead.findFirst({ where: { orgId, contactId: contact.id, deletedAt: null, status: { in: [...OPEN_LEAD_STATUSES] } }, orderBy: { createdAt: 'desc' } });
  let leadId: string; let createdLead = false;
  if (open) {
    leadId = open.id;
    const patch: Prisma.CrmLeadUpdateInput = {};
    if (!open.service && cleanText(a.service, 160)) patch.service = cleanText(a.service, 160);
    if (!open.summary && cleanText(a.summary, 600)) patch.summary = cleanText(a.summary, 600);
    if (Object.keys(patch).length) await prisma.crmLead.update({ where: { id: open.id }, data: patch });
  } else {
    try {
      const l = await prisma.crmLead.create({
        data: {
          orgId, contactId: contact.id, source, sourceRef, service: cleanText(a.service, 160), summary: cleanText(a.summary, 600),
          priority: isPriority(a.priority) ? (a.priority as string) : 'normal', qualification: isQualification(a.qualification) ? (a.qualification as string) : 'unknown',
          assigneeId: a.assigneeId ?? null, custom: leadCustom.value, createdById: a.actorId ?? null,
        },
      });
      leadId = l.id; createdLead = true;
    } catch (e) {
      if (!isUnique(e) || !sourceRef) throw e;
      const l = await prisma.crmLead.findUniqueOrThrow({ where: { orgId_source_sourceRef: { orgId, source, sourceRef } } });
      leadId = l.id;
    }
  }
  // One line per chat per day, not one per message.
  const chatRef = !createdLead && a.continuing && a.sourceRef ? String(a.sourceRef).slice(0, 40) : null;
  const said = chatRef ? await prisma.crmInteraction.findFirst({ where: { contactId: contact.id, orgId, refType: 'enquiry', refId: chatRef, occurredAt: { gt: new Date(Date.now() - REOPEN_AFTER_MS) } }, select: { id: true } }) : null;
  if (said) await prisma.crmContact.updateMany({ where: { id: contact.id, orgId }, data: { lastInteractionAt: new Date() } });
  else await logInteraction(prisma, {
    ...(chatRef ? { refType: 'enquiry', refId: chatRef } : {}),
    orgId, contactId: contact.id, leadId, kind: createdLead ? 'system' : 'chat', actorId: a.actorId,
    summary: createdLead && source === 'prospecting' ? `Added as a lead from prospecting${cleanText(a.service, 160) ? `: ${cleanText(a.service, 160)}` : ''}` : createdLead ? `New enquiry from ${SOURCE_NAME[source] ?? source}${cleanText(a.service, 160) ? `: ${cleanText(a.service, 160)}` : ''}` : (cleanText(a.message, 300) ?? `Enquired again via ${SOURCE_NAME[source] ?? source}${cleanText(a.service, 160) ? `: ${cleanText(a.service, 160)}` : ''}`),
  });
  await prisma.crmLead.update({ where: { id: leadId }, data: { lastInteractionAt: new Date() } });
  // Only enquiries that arrive by themselves: what a person types or imports stays as they left it.
  if (createdLead && !a.quiet && !a.actorId && !a.assigneeId) await assignByRule(orgId, contact.id, leadId).catch((e) => console.error('[crm-assign]', e instanceof Error ? e.message.slice(0, 160) : 'error'));
  if (createdLead && !a.quiet) void import('../automation/engine').then((m) => m.fireTrigger(orgId, 'lead_created', { contactId: contact.id, leadId })).catch(() => null);
  return { leadId, contactId: contact.id, createdContact: created, createdLead };
}

const contactLabel = async (id: string) => { const c = await prisma.crmContact.findUnique({ where: { id }, select: { name: true, email: true, phone: true } }); return c?.name || c?.email || c?.phone || 'a customer'; };

async function assignByRule(orgId: string, contactId: string, leadId: string) {
  const next = await (await import('./setup')).nextAssignee(orgId);
  if (!next) return;
  // Someone who already has an owner stays with them, unless that person has left the organization.
  const had = (await prisma.crmContact.findUnique({ where: { id: contactId }, select: { assigneeId: true } }))?.assigneeId ?? null;
  const here = had ? !!(await prisma.membership.findFirst({ where: { orgId, userId: had, status: 'active' }, select: { id: true } })) : false;
  const owner = had && here ? had : next;
  await prisma.crmContact.updateMany({ where: { id: contactId, orgId, assigneeId: here ? null : had }, data: { assigneeId: owner } });
  await prisma.crmLead.update({ where: { id: leadId }, data: { assigneeId: owner } });
  await logInteraction(prisma, { orgId, contactId, leadId, kind: 'system', summary: 'Assigned automatically by your assignment rule' });
  await notifyAssigned(orgId, owner, null, { id: `lead:${leadId}`, label: `new enquiry from ${await contactLabel(contactId)}`, href: `/crm/contacts/${contactId}` });
}

export async function updateLead(a: Actor, id: string, patch: { status?: unknown; qualification?: unknown; priority?: unknown; assigneeId?: unknown; service?: unknown; nextAction?: unknown; nextActionAt?: unknown; custom?: unknown }, o: { /** Part of a bulk change: the caller tells the person once. */ quiet?: boolean } = {}) {
  if (!canWrite(a)) throw new CrmError(403, 'Your role is read-only.');
  const lead = await prisma.crmLead.findFirst({ where: { id, orgId: a.orgId, deletedAt: null, contact: visible(a) } });
  if (!lead) throw new CrmError(404, 'Lead not found');
  const data: Prisma.CrmLeadUpdateInput = {};
  if (patch.status !== undefined) { if (!isLeadStatus(patch.status)) throw new CrmError(400, 'Unknown status'); data.status = patch.status as string; if (patch.status === 'converted') data.convertedAt = new Date(); }
  if (patch.qualification !== undefined) { if (!isQualification(patch.qualification)) throw new CrmError(400, 'Unknown qualification'); data.qualification = patch.qualification as string; if (patch.qualification !== lead.qualification) { data.qualifiedById = patch.qualification === 'unknown' ? null : a.userId; data.qualifiedAt = patch.qualification === 'unknown' ? null : new Date(); } }
  if (patch.priority !== undefined) { if (!isPriority(patch.priority)) throw new CrmError(400, 'Unknown priority'); data.priority = patch.priority as string; }
  if (patch.assigneeId !== undefined) {
    if (patch.assigneeId && !mayAssignTo(a, String(patch.assigneeId))) throw new CrmError(403, 'You can only assign to yourself.');
    if (patch.assigneeId) { const m = await prisma.membership.findFirst({ where: { orgId: a.orgId, userId: String(patch.assigneeId), status: 'active' }, select: { id: true } }); if (!m) throw new CrmError(400, 'That person is not in this organization.'); }
    data.assigneeId = patch.assigneeId ? String(patch.assigneeId) : null;
  }
  if (patch.service !== undefined) data.service = cleanText(patch.service, 160);
  if (patch.nextAction !== undefined) data.nextAction = cleanText(patch.nextAction, 300);
  if (patch.nextActionAt !== undefined) { const t = patch.nextActionAt ? new Date(String(patch.nextActionAt)) : null; if (t && isNaN(t.getTime())) throw new CrmError(400, 'Bad date'); data.nextActionAt = t; }
  if (patch.custom !== undefined) { const r = validateCustom(await customDefs(a.orgId, 'lead'), patch.custom); if (r.errors.length) throw new CrmError(400, r.errors.join('; ')); data.custom = { ...(lead.custom as object ?? {}), ...r.value }; }
  const updated = await prisma.crmLead.update({ where: { id }, data });
  if (data.status && data.status !== lead.status) {
    await logInteraction(prisma, { orgId: a.orgId, contactId: lead.contactId, leadId: id, kind: 'status_change', summary: `Lead status: ${lead.status} → ${data.status}`, actorId: a.userId });
    if (data.status === 'converted') await prisma.crmContact.update({ where: { id: lead.contactId }, data: { status: 'customer', convertedAt: new Date() } });
    if (data.status === 'qualified') void import('../automation/engine').then((m) => m.fireTrigger(a.orgId, 'lead_qualified', { contactId: lead.contactId, leadId: id })).catch(() => null);
  }
  if (data.qualification && data.qualification !== lead.qualification) await logInteraction(prisma, { orgId: a.orgId, contactId: lead.contactId, leadId: id, kind: 'status_change', summary: `Qualification: ${lead.qualification} → ${data.qualification}`, actorId: a.userId });
  if (patch.assigneeId !== undefined && updated.assigneeId !== lead.assigneeId) {
    const who = updated.assigneeId ? await prisma.user.findUnique({ where: { id: updated.assigneeId }, select: { name: true, email: true } }) : null;
    await logInteraction(prisma, { orgId: a.orgId, contactId: lead.contactId, leadId: id, kind: 'status_change', summary: updated.assigneeId ? `Enquiry assigned to ${who?.name || who?.email || 'a team member'}` : 'Enquiry unassigned', actorId: a.userId });
    if (!o.quiet) await notifyAssigned(a.orgId, updated.assigneeId, a.userId, { id: `lead:${id}`, label: `enquiry from ${await contactLabel(lead.contactId)}`, href: `/crm/contacts/${lead.contactId}`, at: updated.updatedAt });
  }
  return updated;
}

export async function addNote(a: Actor, contactId: string, body: unknown, kind: 'note' | 'call' = 'note') {
  if (!canWrite(a)) throw new CrmError(403, 'Your role is read-only.');
  const text = cleanText(body, 4000);
  if (!text) throw new CrmError(400, 'Write something first.');
  const c = await prisma.crmContact.findFirst({ where: { id: contactId, orgId: a.orgId, deletedAt: null, ...visible(a) }, select: { id: true } });
  if (!c) throw new CrmError(404, 'Contact not found');
  await logInteraction(prisma, { orgId: a.orgId, contactId, kind, summary: text.slice(0, 200), body: text, actorId: a.userId });
}

// ── Companies ────────────────────────────────────────────────────────────────────────────────────────────────────────

/** The organization's company of this name or website, made if there is none. A name that was merged into another company leads to that one. */
export async function ensureCompany(orgId: string, c: { name: string; website?: unknown; industry?: unknown }) {
  const domain = domainOf(c.website);
  let company = domain ? await prisma.crmCompany.findFirst({ where: { orgId, domain, deletedAt: null } }) : null;
  if (!company) company = await prisma.crmCompany.findFirst({ where: { orgId, nameNorm: normName(c.name), deletedAt: null } });
  for (let id = company ? null : (await prisma.crmCompany.findFirst({ where: { orgId, mergedIntoId: { not: null }, nameNorm: normName(c.name) }, orderBy: { deletedAt: 'desc' }, select: { mergedIntoId: true } }))?.mergedIntoId ?? null, n = 0; id && !company && n < 5; n++) {
    const into: { mergedIntoId: string | null; deletedAt: Date | null } | null = await prisma.crmCompany.findFirst({ where: { id, orgId }, select: { mergedIntoId: true, deletedAt: true } });
    if (into && !into.deletedAt) company = await prisma.crmCompany.findFirst({ where: { id, orgId } });
    id = into?.mergedIntoId ?? null;
  }
  if (!company) {
    try { company = await prisma.crmCompany.create({ data: { orgId, name: c.name.slice(0, 200), nameNorm: normName(c.name), domain, website: cleanText(c.website, 300), industry: cleanText(c.industry, 120) } }); }
    catch (e) { if (!isUnique(e)) throw e; company = await prisma.crmCompany.findFirstOrThrow({ where: { orgId, domain } }); }
  }
  return company;
}

export async function linkCompany(orgId: string, contactId: string, c: { name: string; website?: unknown; industry?: unknown; role?: unknown }) {
  const company = await ensureCompany(orgId, c);
  const first = (await prisma.crmContactCompany.count({ where: { contactId } })) === 0;
  await prisma.crmContactCompany.upsert({ where: { contactId_companyId: { contactId, companyId: company.id } }, create: { contactId, companyId: company.id, role: cleanText(c.role, 120), isPrimary: first }, update: {} });
  return company;
}

// ── Merge ────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Fold `dropId` into `keepId` in one transaction. Nothing is deleted: leads, timeline and companies move across, the kept record's own values win, and the dropped record is retired with a pointer. */
export async function mergeContacts(a: Actor, keepId: string, dropId: string) {
  if (!atLeast(a.role, 'manager')) throw new CrmError(403, 'Only managers and above can merge contacts.');
  if (keepId === dropId) throw new CrmError(400, 'Pick two different contacts.');
  return prisma.$transaction(async (tx) => {
    const [keep, drop] = await Promise.all([
      tx.crmContact.findFirst({ where: { id: keepId, orgId: a.orgId, deletedAt: null } }),
      tx.crmContact.findFirst({ where: { id: dropId, orgId: a.orgId, deletedAt: null } }),
    ]);
    if (!keep || !drop) throw new CrmError(404, 'Contact not found');
    // Free the dropped record's identity keys first, so the kept record can take them.
    await tx.crmContact.update({ where: { id: dropId }, data: { emailNorm: null, phoneNorm: null } });
    const fill: Prisma.CrmContactUpdateInput = {};
    if (!keep.name && drop.name) fill.name = drop.name;
    if (!keep.address && drop.address) fill.address = drop.address;
    if (!keep.emailNorm && drop.emailNorm) { fill.email = drop.email; fill.emailNorm = drop.emailNorm; }
    if (!keep.phoneNorm && drop.phoneNorm) { fill.phone = drop.phone; fill.phoneNorm = drop.phoneNorm; }
    if (!keep.assigneeId && drop.assigneeId) fill.assigneeId = drop.assigneeId;
    if (!keep.source && drop.source) fill.source = drop.source;
    fill.tags = cleanTags([...(Array.isArray(keep.tags) ? (keep.tags as string[]) : []), ...(Array.isArray(drop.tags) ? (drop.tags as string[]) : [])]);
    fill.custom = { ...((drop.custom as object) ?? {}), ...((keep.custom as object) ?? {}) };
    for (const k of ['emailOptOutAt', 'whatsappOptOutAt', 'telegramOptOutAt'] as const) if (drop[k] && !keep[k]) fill[k] = drop[k]; // a "no" survives a merge
    if (drop.status === 'customer' || keep.status === 'customer') fill.status = 'customer';
    if (drop.lastInteractionAt && (!keep.lastInteractionAt || drop.lastInteractionAt > keep.lastInteractionAt)) fill.lastInteractionAt = drop.lastInteractionAt;
    const kept = await tx.crmContact.update({ where: { id: keepId }, data: fill });
    await moveIdentities(tx, a.orgId, drop, kept, a.userId);
    await tx.crmLead.updateMany({ where: { contactId: dropId }, data: { contactId: keepId } });
    await tx.crmInteraction.updateMany({ where: { contactId: dropId }, data: { contactId: keepId } });
    // The rest of the customer's history moves too, or it would disappear from their profile.
    await tx.crmAppointment.updateMany({ where: { orgId: a.orgId, contactId: dropId }, data: { contactId: keepId } });
    await tx.crmConversation.updateMany({ where: { orgId: a.orgId, contactId: dropId }, data: { contactId: keepId } });
    await tx.crmContactTask.updateMany({ where: { orgId: a.orgId, contactId: dropId }, data: { contactId: keepId } });
    await tx.crmOpportunity.updateMany({ where: { orgId: a.orgId, contactId: dropId }, data: { contactId: keepId } });
    await tx.crmAutomationSend.updateMany({ where: { orgId: a.orgId, contactId: dropId }, data: { contactId: keepId } });
    await tx.crmSuggestionDecision.updateMany({ where: { orgId: a.orgId, contactId: dropId }, data: { contactId: keepId } });
    await (await import('../sales/merge')).mergeSales(tx, a.orgId, keepId, dropId);
    const links = await tx.crmContactCompany.findMany({ where: { contactId: dropId } });
    for (const l of links) {
      await tx.crmContactCompany.upsert({ where: { contactId_companyId: { contactId: keepId, companyId: l.companyId } }, create: { contactId: keepId, companyId: l.companyId, role: l.role, isPrimary: false }, update: {} });
    }
    await tx.crmContactCompany.deleteMany({ where: { contactId: dropId } });
    await tx.crmContact.update({ where: { id: dropId }, data: { mergedIntoId: keepId, deletedAt: new Date() } });
    await tx.crmInteraction.create({ data: { orgId: a.orgId, contactId: keepId, kind: 'merge', summary: `Merged duplicate record "${drop.name ?? drop.email ?? drop.phone ?? 'unnamed'}" into this contact`, actorId: a.userId } });
    const [x, y] = keepId < dropId ? [keepId, dropId] : [dropId, keepId];
    await tx.crmDuplicate.updateMany({ where: { orgId: a.orgId, OR: [{ aId: dropId }, { bId: dropId }, { aId: x, bId: y }], status: 'pending' }, data: { status: 'merged', decidedBy: a.userId } });
    return { keptId: keepId };
  });
}

export async function dismissDuplicate(a: Actor, id: string) {
  if (!atLeast(a.role, 'manager')) throw new CrmError(403, 'Only managers and above can review duplicates.');
  const r = await prisma.crmDuplicate.updateMany({ where: { id, orgId: a.orgId, status: 'pending' }, data: { status: 'dismissed', decidedBy: a.userId } });
  if (!r.count) throw new CrmError(404, 'Not found');
}

// ── Reads ────────────────────────────────────────────────────────────────────────────────────────────────────────────

export const LEAD_SORTS = { newest: { createdAt: 'desc' }, oldest: { createdAt: 'asc' }, recent: { lastInteractionAt: { sort: 'desc', nulls: 'last' } } } as const;

export const leadOrder = (sort?: string) => (LEAD_SORTS as Record<string, Prisma.CrmLeadOrderByWithRelationInput>)[sort ?? 'newest'] ?? LEAD_SORTS.newest;

export interface LeadFilter { tag?: string; /** set by listLeads for the follow-up view */ followUpBefore?: Date; q?: string; status?: string; source?: string; priority?: string; qualification?: string; assignee?: string; sort?: string; limit?: number; offset?: number }

/** Phone matches for a search. Only something written like a phone number is compared without its spacing, so the digits in a name do not match numbers. */
export const phoneMatches = (q: string) => {
  const digits = /^[\d\s+().-]+$/.test(q) ? q.replace(/[^\d+]/g, '') : '';
  return digits ? [{ phone: { contains: q } }, { phone: { contains: digits } }, { phoneNorm: { contains: digits } }] : [{ phone: { contains: q } }];
};

/** The same search over a contact's further emails and phones. */
export const identityMatches = (q: string): Prisma.CrmContactWhereInput[] => { const digits = /^[\d\s+().-]+$/.test(q) ? q.replace(/[^\d+]/g, '') : ''; return [{ identities: { some: { OR: [{ value: { contains: q } }, ...(digits ? [{ norm: { contains: digits } }] : [])] } } }]; };

export function leadWhere(a: Actor, f: LeadFilter): Prisma.CrmLeadWhereInput {
  const and: Prisma.CrmLeadWhereInput[] = [{ orgId: a.orgId, deletedAt: null, contact: { deletedAt: null, ...visible(a) } }];
  if (f.status && isLeadStatus(f.status)) and.push({ status: f.status });
  if (f.status === 'open') and.push({ status: { in: [...OPEN_LEAD_STATUSES] } });
  if (f.status === 'follow_up') and.push({ status: { in: [...OPEN_LEAD_STATUSES] }, nextActionAt: { lt: f.followUpBefore ?? new Date() } });
  if (f.tag) and.push({ contact: { tags: { array_contains: cleanTags(f.tag)[0] ?? '' } } });
  if (f.source && isSource(f.source)) and.push({ source: f.source });
  if (f.priority && isPriority(f.priority)) and.push({ priority: f.priority });
  if (f.qualification && isQualification(f.qualification)) and.push({ qualification: f.qualification });
  if (f.assignee === 'none') and.push({ assigneeId: null }); else if (f.assignee === 'me') and.push({ assigneeId: a.userId }); else if (f.assignee) and.push({ assigneeId: f.assignee });
  const q = f.q?.trim();
  if (q) and.push({ OR: [{ service: { contains: q } }, { contact: { OR: [{ name: { contains: q } }, { email: { contains: q } }, ...phoneMatches(q), ...identityMatches(q)] } }] });
  return { AND: and };
}

export async function listLeads(a: Actor, f: LeadFilter) {
  const followUpBefore = (await todayBounds(a.orgId)).end;
  const where = leadWhere(a, { ...f, followUpBefore });
  const unfiltered = { ...f, status: undefined, followUpBefore };
  const orderBy = leadOrder(f.sort);
  const [byStatus, followUp, total, rows] = await Promise.all([
    prisma.crmLead.groupBy({ by: ['status'], where: leadWhere(a, unfiltered), _count: { _all: true } }),
    prisma.crmLead.count({ where: leadWhere(a, { ...unfiltered, status: 'follow_up' }) }),
    prisma.crmLead.count({ where }),
    prisma.crmLead.findMany({ where, orderBy, take: Math.min(200, f.limit ?? 50), skip: f.offset ?? 0, include: { contact: { select: { id: true, name: true, email: true, phone: true, status: true, tags: true, companies: { take: 1, orderBy: { isPrimary: 'desc' }, select: { company: { select: { id: true, name: true } } } } } } } }),
  ]);
  const counts: Record<string, number> = { follow_up: followUp, all: 0 };
  for (const g of byStatus) { counts[g.status] = g._count._all; counts.all += g._count._all; }
  return { total, leads: rows, counts };
}

async function tagContactOfLead(a: Actor, leadId: string, tag: string) {
  const l = await prisma.crmLead.findFirst({ where: { id: leadId, orgId: a.orgId, deletedAt: null, contact: visible(a) }, select: { contact: { select: { id: true, tags: true } } } });
  if (!l) throw new CrmError(404, 'Lead not found');
  await prisma.crmContact.update({ where: { id: l.contact.id }, data: { tags: cleanTags([...(Array.isArray(l.contact.tags) ? (l.contact.tags as string[]) : []), tag]) } });
}

export async function bulkUpdateLeads(a: Actor, ids: string[], patch: { status?: unknown; assigneeId?: unknown; priority?: unknown; addTag?: unknown }) {
  if (!canWrite(a)) throw new CrmError(403, 'Your role is read-only.');
  if (!ids.length || ids.length > 200) throw new CrmError(400, 'Choose between 1 and 200 leads.');
  let done = 0;
  const { addTag, ...change } = patch;
  const tag = cleanTags(addTag)[0];
  for (const id of ids) { try { await updateLead(a, id, change, { quiet: true }); if (tag) await tagContactOfLead(a, id, tag); done++; } catch (e) { if (!(e instanceof CrmError) || e.status >= 500) throw e; } }
  if (change.assigneeId && done) await notify(a.orgId, [String(change.assigneeId)], { kind: 'assigned', title: `Assigned to you: ${done} enquir${done === 1 ? 'y' : 'ies'}`, href: '/crm/leads', key: `assigned:bulk:${Date.now()}`, actorId: a.userId });
  return { updated: done, skipped: ids.length - done };
}

export async function contactTimeline(a: Actor, contactId: string) {
  const contact = await prisma.crmContact.findFirst({
    where: { id: contactId, orgId: a.orgId, deletedAt: null, ...visible(a) },
    include: { leads: { where: { deletedAt: null }, orderBy: { createdAt: 'desc' } }, companies: { include: { company: { select: { id: true, name: true, website: true } } } }, identities: { orderBy: { createdAt: 'asc' }, select: { id: true, kind: true, value: true } } },
  });
  if (!contact) throw new CrmError(404, 'Contact not found');
  const timeline = await prisma.crmInteraction.findMany({ where: { contactId, orgId: a.orgId }, orderBy: { occurredAt: 'desc' }, take: 300 });
  return { contact, timeline };
}
