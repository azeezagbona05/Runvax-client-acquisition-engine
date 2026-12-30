import { relatedOpportunities } from './pipeline';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { atLeast } from '@/lib/org/roles';
import { contactByIdentity } from './identities';
import { notify, notifyAssigned } from './notify';
import { phoneMatches, identityMatches, visibleContacts, maySeeContact, defaultCountry, type Actor, CrmError, canWrite, canSeeAll, customDefs, recordEnquiry, resolveContact, linkCompany, logInteraction } from './service';
import {
  cleanText, cleanTags, normEmail, normPhone, normName, domainOf, validateCustom, fieldKey, toCsv, parseCsv, isContactStatus, isSource,
  FIELD_TYPES, FIELD_ENTITIES, OPEN_LEAD_STATUSES,
} from './normalize';

const visible = visibleContacts;
const isUnique = (e: unknown) => e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002';

// ── Contacts ─────────────────────────────────────────────────────────────────────────────────────────────────────────

export const CONTACT_VIEWS = ['all', 'prospects', 'customers', 'active', 'inactive', 'archived'] as const;
export type ContactView = (typeof CONTACT_VIEWS)[number];
/** "Active customer" means a customer you have dealt with in this many days. */
export const ACTIVE_DAYS = 90;
function viewFilter(view: ContactView): Prisma.CrmContactWhereInput {
  if (view === 'archived') return { deletedAt: { not: null }, mergedIntoId: null };
  const live = { deletedAt: null };
  if (view === 'prospects') return { ...live, status: 'lead' };
  if (view === 'customers') return { ...live, status: 'customer' };
  if (view === 'active') return { ...live, status: 'customer', lastInteractionAt: { gte: new Date(Date.now() - ACTIVE_DAYS * 86_400_000) } };
  if (view === 'inactive') return { ...live, status: 'inactive' };
  return live;
}

export interface ContactFilter { view?: string; q?: string; status?: string; assignee?: string; tag?: string; companyId?: string; sort?: string; limit?: number; offset?: number }

export async function listContacts(a: Actor, f: ContactFilter) {
  const view: ContactView = CONTACT_VIEWS.find((v) => v === f.view) ?? 'all';
  const manager = atLeast(a.role, 'manager');
  if (view === 'archived' && !manager) throw new CrmError(403, 'Only managers and above can see archived contacts.');
  const and: Prisma.CrmContactWhereInput[] = [{ orgId: a.orgId }, visible(a)];
  if (f.status && isContactStatus(f.status)) and.push({ status: f.status });
  if (f.assignee === 'none') and.push({ assigneeId: null }); else if (f.assignee === 'me') and.push({ assigneeId: a.userId }); else if (f.assignee) and.push({ assigneeId: f.assignee });
  if (f.tag) and.push({ tags: { array_contains: cleanTags(f.tag)[0] ?? '' } });
  if (f.companyId) and.push({ companies: { some: { companyId: f.companyId } } });
  const q = f.q?.trim();
  if (q) and.push({ OR: [{ name: { contains: q } }, { email: { contains: q } }, ...phoneMatches(q), ...identityMatches(q)] });
  const where = { AND: [...and, viewFilter(view)] };
  const orderBy: Prisma.CrmContactOrderByWithRelationInput = f.sort === 'name' ? { name: 'asc' } : f.sort === 'recent' ? { lastInteractionAt: { sort: 'desc', nulls: 'last' } } : { createdAt: 'desc' };
  const shown = CONTACT_VIEWS.filter((v) => manager || v !== 'archived');
  const counts = Object.fromEntries(await Promise.all(shown.map(async (v) => [v, await prisma.crmContact.count({ where: { AND: [...and, viewFilter(v)] } })] as const))) as Partial<Record<ContactView, number>>;
  const [total, contacts] = await Promise.all([
    prisma.crmContact.count({ where }),
    prisma.crmContact.findMany({ where, orderBy, take: Math.min(200, f.limit ?? 50), skip: f.offset ?? 0, include: { companies: { take: 1, orderBy: { isPrimary: 'desc' }, select: { company: { select: { id: true, name: true } } } }, _count: { select: { leads: true } } } }),
  ]);
  return { total, contacts, counts };
}

/** New values over the old ones; a field sent empty is cleared. */
function mergeCustom(before: unknown, sent: unknown, valid: object): Prisma.InputJsonObject {
  const merged: Record<string, unknown> = { ...((before as object) ?? {}), ...valid };
  for (const [k, v] of Object.entries((sent && typeof sent === 'object' ? sent : {}) as Record<string, unknown>)) if (v === '' || v === null) delete merged[k];
  return merged as Prisma.InputJsonObject;
}

export async function updateContact(a: Actor, id: string, p: { name?: unknown; email?: unknown; phone?: unknown; address?: unknown; status?: unknown; assigneeId?: unknown; tags?: unknown; custom?: unknown }, o: { /** Part of a bulk change: the caller tells the person once. */ quiet?: boolean } = {}) {
  if (!canWrite(a)) throw new CrmError(403, 'Your role is read-only.');
  const c = await prisma.crmContact.findFirst({ where: { id, orgId: a.orgId, deletedAt: null, ...visible(a) } });
  if (!c) throw new CrmError(404, 'Contact not found');
  const data: Prisma.CrmContactUpdateInput = {};
  if (p.name !== undefined) data.name = cleanText(p.name, 200);
  if (p.address !== undefined) data.address = cleanText(p.address, 400);
  if (p.email !== undefined) { const e = normEmail(p.email); if (p.email && !e) throw new CrmError(400, 'That email address does not look right.'); data.email = e ? String(p.email).trim() : null; data.emailNorm = e; }
  if (p.phone !== undefined) { const n = normPhone(p.phone, await defaultCountry(a.orgId)); if (p.phone && !n) throw new CrmError(400, 'That phone number does not look right.'); data.phone = n ? String(p.phone).trim() : null; data.phoneNorm = n; }
  if (p.status !== undefined) { if (!isContactStatus(p.status)) throw new CrmError(400, 'Unknown status'); data.status = p.status as string; if (p.status === 'customer' && c.status !== 'customer' && !c.convertedAt) data.convertedAt = new Date(); }
  if (p.assigneeId !== undefined) {
    if (p.assigneeId && !canSeeAll(a) && p.assigneeId !== a.userId) throw new CrmError(403, 'You can only assign to yourself.');
    if (p.assigneeId && !(await prisma.membership.findFirst({ where: { orgId: a.orgId, userId: String(p.assigneeId), status: 'active' }, select: { id: true } }))) throw new CrmError(400, 'That person is not in this organization.');
    data.assigneeId = p.assigneeId ? String(p.assigneeId) : null;
  }
  if (p.tags !== undefined) data.tags = cleanTags(p.tags);
  if (p.custom !== undefined) { const r = validateCustom(await customDefs(a.orgId, 'contact'), p.custom); if (r.errors.length) throw new CrmError(400, r.errors.join('; ')); data.custom = mergeCustom(c.custom, p.custom, r.value); }
  // An address kept as a further one: on this contact it becomes the main one, on another it is a duplicate.
  for (const [kind, norm] of [['email', data.emailNorm], ['phone', data.phoneNorm]] as const) {
    if (typeof norm !== 'string') continue;
    const has = await contactByIdentity(a.orgId, kind, norm);
    if (has && has.id !== id) throw new CrmError(409, 'Another contact already has that email or phone. Merge them from Duplicates instead.');
    await prisma.crmContactIdentity.deleteMany({ where: { orgId: a.orgId, contactId: id, kind, norm } });
  }
  try {
    const updated = await prisma.crmContact.update({ where: { id }, data });
    // Status and ownership changes belong in the customer's history.
    if (updated.status !== c.status) await logInteraction(prisma, { orgId: a.orgId, contactId: id, kind: 'status_change', summary: `Status: ${c.status} → ${updated.status}`, actorId: a.userId });
    if (updated.assigneeId !== c.assigneeId) {
      const who = updated.assigneeId ? await prisma.user.findUnique({ where: { id: updated.assigneeId }, select: { name: true, email: true } }) : null;
      await logInteraction(prisma, { orgId: a.orgId, contactId: id, kind: 'status_change', summary: updated.assigneeId ? `Assigned to ${who?.name || who?.email || 'a team member'}` : 'Unassigned', actorId: a.userId });
      if (!o.quiet) await notifyAssigned(a.orgId, updated.assigneeId, a.userId, { id: `contact:${id}`, label: updated.name || updated.email || updated.phone || 'a customer', href: `/crm/contacts/${id}`, at: updated.updatedAt });
    }
    return updated;
  }
  catch (e) { if (isUnique(e)) throw new CrmError(409, 'Another contact already has that email or phone. Merge them from Duplicates instead.'); throw e; }
}

export async function createContact(a: Actor, p: { name?: unknown; email?: unknown; phone?: unknown; company?: unknown; tags?: unknown; source?: string }) {
  if (!canWrite(a)) throw new CrmError(403, 'Your role is read-only.');
  if (!canSeeAll(a)) {
    const email = normEmail(p.email), phone = normPhone(p.phone, await defaultCountry(a.orgId));
    const known = (await Promise.all([email ? contactByIdentity(a.orgId, 'email', email) : null, phone ? contactByIdentity(a.orgId, 'phone', phone) : null])).filter((k): k is NonNullable<typeof k> => !!k);
    for (const k of known) if (!(await maySeeContact(a, k.id))) throw new CrmError(409, 'A colleague already looks after this person. Ask a manager to share or reassign them.');
  }
  const { contact, created } = await resolveContact(a.orgId, { name: p.name, email: p.email, phone: p.phone, source: p.source ?? 'manual', actorId: a.userId });
  const tags = cleanTags(p.tags);
  if (tags.length) {
    // Added to what is there: the person may already be known, with tags of their own.
    const cur = await prisma.crmContact.findUnique({ where: { id: contact.id }, select: { tags: true } });
    await prisma.crmContact.update({ where: { id: contact.id }, data: { tags: cleanTags([...(Array.isArray(cur?.tags) ? (cur!.tags as string[]) : []), ...tags]) } });
  }
  const company = cleanText(p.company, 200);
  if (company) await linkCompany(a.orgId, contact.id, { name: company });
  return { id: contact.id, created };
}

/** One change to many contacts. Each is checked on its own, so one that is out of reach is skipped rather than failing the rest. */
export async function bulkUpdateContacts(a: Actor, ids: string[], p: { assigneeId?: unknown; status?: unknown; addTag?: unknown; archive?: unknown }) {
  if (!canWrite(a)) throw new CrmError(403, 'Your role is read-only.');
  if (!ids.length || ids.length > 200) throw new CrmError(400, 'Choose between 1 and 200 contacts.');
  if (p.archive !== undefined && !atLeast(a.role, 'manager')) throw new CrmError(403, 'Only managers and above can archive or restore contacts.');
  if (p.archive !== undefined) {
    const archive = p.archive === true;
    const rows = await prisma.crmContact.findMany({ where: { id: { in: ids }, orgId: a.orgId, mergedIntoId: null, deletedAt: archive ? null : { not: null } }, select: { id: true } });
    for (const c of rows) {
      await prisma.crmContact.update({ where: { id: c.id }, data: { deletedAt: archive ? new Date() : null } });
      await logInteraction(prisma, { orgId: a.orgId, contactId: c.id, kind: 'system', summary: archive ? 'Archived' : 'Restored from the archive', actorId: a.userId });
    }
    return { updated: rows.length, skipped: ids.length - rows.length };
  }
  const tag = cleanTags(p.addTag)[0];
  let done = 0;
  for (const id of ids) {
    try {
      const patch: { assigneeId?: unknown; status?: unknown; tags?: unknown } = { assigneeId: p.assigneeId, status: p.status };
      if (tag) { const c = await prisma.crmContact.findFirst({ where: { id, orgId: a.orgId, deletedAt: null }, select: { tags: true } }); patch.tags = [...(Array.isArray(c?.tags) ? (c!.tags as string[]) : []), tag]; }
      await updateContact(a, id, patch, { quiet: true }); done++;
    } catch (e) { if (!(e instanceof CrmError) || e.status >= 500) throw e; }
  }
  if (p.assigneeId && done) await notify(a.orgId, [String(p.assigneeId)], { kind: 'assigned', title: `Assigned to you: ${done} contact${done === 1 ? '' : 's'}`, href: '/crm/contacts', key: `assigned:bulk:${Date.now()}`, actorId: a.userId });
  return { updated: done, skipped: ids.length - done };
}

// ── Companies ────────────────────────────────────────────────────────────────────────────────────────────────────────

export async function listCompanies(a: Actor, f: { q?: string; limit?: number; offset?: number }) {
  const where: Prisma.CrmCompanyWhereInput = { orgId: a.orgId, deletedAt: null, ...(f.q?.trim() ? { OR: [{ name: { contains: f.q.trim() } }, { domain: { contains: f.q.trim() } }, { industry: { contains: f.q.trim() } }] } : {}) };
  const [total, companies] = await Promise.all([prisma.crmCompany.count({ where }), prisma.crmCompany.findMany({ where, orderBy: { name: 'asc' }, take: Math.min(200, f.limit ?? 50), skip: f.offset ?? 0, include: { _count: { select: { contacts: true } } } })]);
  return { total, companies };
}

/** A company's record is built from its people: their history, appointments, conversations and tasks, limited to the people this person may see. */
export async function getCompany(a: Actor, id: string) {
  const c = await prisma.crmCompany.findFirst({ where: { id, orgId: a.orgId, deletedAt: null }, include: { contacts: { where: { contact: { deletedAt: null, ...visible(a) } }, include: { contact: { select: { id: true, name: true, email: true, phone: true, status: true, lastInteractionAt: true } } } } } });
  if (!c) throw new CrmError(404, 'Company not found');
  const ids = c.contacts.map((x) => x.contactId);
  const where = { orgId: a.orgId, contactId: { in: ids } };
  const conv = canSeeAll(a) ? {} : { OR: [{ assigneeId: null }, { assigneeId: a.userId }, { takeoverBy: a.userId }] };
  const [activity, appointments, conversations, tasks] = ids.length ? await Promise.all([
    prisma.crmInteraction.findMany({ where, orderBy: { occurredAt: 'desc' }, take: 50 }),
    prisma.crmAppointment.findMany({ where, orderBy: { startsAt: 'desc' }, take: 50, select: { id: true, contactId: true, serviceName: true, startsAt: true, status: true } }),
    prisma.crmConversation.findMany({ where: { AND: [where, conv] }, orderBy: { lastMessageAt: 'desc' }, take: 50, select: { id: true, contactId: true, channel: true, agentName: true, status: true, lastMessageAt: true, handoffAt: true } }),
    prisma.crmContactTask.findMany({ where, orderBy: [{ doneAt: 'asc' }, { dueAt: 'asc' }], take: 100, include: { contact: { select: { id: true, name: true, email: true, phone: true } } } }),
  ]) : [[], [], [], []];
  // Opportunities put against this company, and those of its people.
  const opportunities = await relatedOpportunities(a, { OR: [{ companyId: c.id }, { contactId: { in: ids } }] });
  return { company: c, activity, appointments, conversations, tasks, opportunities };
}

export async function saveCompany(a: Actor, id: string | null, p: { name?: unknown; website?: unknown; industry?: unknown; email?: unknown; phone?: unknown; address?: unknown; notes?: unknown; custom?: unknown; assigneeId?: unknown }) {
  if (!canWrite(a)) throw new CrmError(403, 'Your role is read-only.');
  const name = cleanText(p.name, 200);
  if (!id && !name) throw new CrmError(400, 'A company name is needed.');
  const cd = p.custom !== undefined ? validateCustom(await customDefs(a.orgId, 'company'), p.custom) : null;
  if (cd?.errors.length) throw new CrmError(400, cd.errors.join('; '));
  let assignee: string | null | undefined;
  if (p.assigneeId !== undefined) {
    assignee = p.assigneeId ? String(p.assigneeId) : null;
    if (assignee && !canSeeAll(a) && assignee !== a.userId) throw new CrmError(403, 'You can only assign to yourself.');
    if (assignee && !(await prisma.membership.findFirst({ where: { orgId: a.orgId, userId: assignee, status: 'active' }, select: { id: true } }))) throw new CrmError(400, 'That person is not in this organization.');
  }
  const data = {
    ...(assignee !== undefined ? { assigneeId: assignee } : {}),
    ...(name ? { name, nameNorm: normName(name) } : {}),
    ...(p.website !== undefined ? { website: cleanText(p.website, 300), domain: domainOf(p.website) } : {}),
    ...(p.industry !== undefined ? { industry: cleanText(p.industry, 120) } : {}), ...(p.email !== undefined ? { email: normEmail(p.email) } : {}),
    ...(p.phone !== undefined ? { phone: cleanText(p.phone, 40) } : {}), ...(p.address !== undefined ? { address: cleanText(p.address, 400) } : {}),
    ...(p.notes !== undefined ? { notes: cleanText(p.notes, 4000) } : {}),
  };
  try {
    if (id) {
      const own = await prisma.crmCompany.findFirst({ where: { id, orgId: a.orgId, deletedAt: null }, select: { custom: true } });
      if (!own) throw new CrmError(404, 'Company not found');
      return await prisma.crmCompany.update({ where: { id }, data: { ...data, ...(cd ? { custom: mergeCustom(own.custom, p.custom, cd.value) } : {}) } });
    }
    return await prisma.crmCompany.create({ data: { orgId: a.orgId, createdById: a.userId, name: name!, nameNorm: normName(name), ...data, ...(cd ? { custom: cd.value } : {}) } });
  } catch (e) { if (isUnique(e)) throw new CrmError(409, 'A company with that website already exists.'); throw e; }
}

export async function linkContactToCompany(a: Actor, contactId: string, companyId: string, role?: unknown, unlink = false) {
  if (!canWrite(a)) throw new CrmError(403, 'Your role is read-only.');
  const [c, co] = await Promise.all([
    prisma.crmContact.findFirst({ where: { id: contactId, orgId: a.orgId, deletedAt: null, ...visible(a) }, select: { id: true } }),
    prisma.crmCompany.findFirst({ where: { id: companyId, orgId: a.orgId, deletedAt: null }, select: { id: true } }),
  ]);
  if (!c || !co) throw new CrmError(404, 'Not found');
  if (unlink) { await prisma.crmContactCompany.deleteMany({ where: { contactId, companyId } }); return; }
  await prisma.crmContactCompany.upsert({ where: { contactId_companyId: { contactId, companyId } }, create: { contactId, companyId, role: cleanText(role, 120) }, update: { role: cleanText(role, 120) } });
}

// ── Duplicates ───────────────────────────────────────────────────────────────────────────────────────────────────────

export async function listDuplicates(a: Actor) {
  if (!atLeast(a.role, 'manager')) throw new CrmError(403, 'Only managers and above can review duplicates.');
  const rows = await prisma.crmDuplicate.findMany({ where: { orgId: a.orgId, status: 'pending' }, orderBy: { createdAt: 'desc' }, take: 100 });
  const ids = Array.from(new Set(rows.flatMap((r) => [r.aId, r.bId])));
  const contacts = await prisma.crmContact.findMany({ where: { orgId: a.orgId, id: { in: ids }, deletedAt: null }, select: { id: true, name: true, email: true, phone: true, createdAt: true, _count: { select: { leads: true, interactions: true } } } });
  const by = new Map(contacts.map((c) => [c.id, c]));
  return rows.filter((r) => by.has(r.aId) && by.has(r.bId)).map((r) => ({ id: r.id, reason: r.reason, a: by.get(r.aId)!, b: by.get(r.bId)! }));
}

// ── Custom fields ────────────────────────────────────────────────────────────────────────────────────────────────────

export async function listFields(a: Actor) { return prisma.crmCustomField.findMany({ where: { orgId: a.orgId }, orderBy: [{ entity: 'asc' }, { position: 'asc' }] }); }

export async function createField(a: Actor, p: { entity?: unknown; label?: unknown; type?: unknown; options?: unknown; required?: unknown }) {
  if (!atLeast(a.role, 'admin')) throw new CrmError(403, 'Only admins can change custom fields.');
  const label = cleanText(p.label, 80);
  if (!label) throw new CrmError(400, 'A label is needed.');
  if (!(FIELD_ENTITIES as readonly string[]).includes(String(p.entity))) throw new CrmError(400, 'Unknown entity');
  if (!(FIELD_TYPES as readonly string[]).includes(String(p.type))) throw new CrmError(400, 'Unknown field type');
  const options = p.type === 'select' ? (Array.isArray(p.options) ? p.options : String(p.options ?? '').split(',')).map((o) => String(o).trim()).filter(Boolean).slice(0, 50) : null;
  if (p.type === 'select' && !options?.length) throw new CrmError(400, 'Add at least one option.');
  const key = fieldKey(label);
  if (!key) throw new CrmError(400, 'Use letters or numbers in the label.');
  const position = await prisma.crmCustomField.count({ where: { orgId: a.orgId, entity: String(p.entity) } });
  try { return await prisma.crmCustomField.create({ data: { orgId: a.orgId, entity: String(p.entity), key, label, type: String(p.type), options: options ?? undefined, required: p.required === true, position } }); }
  catch (e) { if (isUnique(e)) throw new CrmError(409, 'A field with that name already exists.'); throw e; }
}

export async function deleteField(a: Actor, id: string) {
  if (!atLeast(a.role, 'admin')) throw new CrmError(403, 'Only admins can change custom fields.');
  const r = await prisma.crmCustomField.deleteMany({ where: { id, orgId: a.orgId } });
  if (!r.count) throw new CrmError(404, 'Not found');
}

// ── Import / export ──────────────────────────────────────────────────────────────────────────────────────────────────

const HEADER_ALIASES: Record<string, string> = {
  name: 'name', 'full name': 'name', fullname: 'name', contact: 'name', email: 'email', 'e-mail': 'email', 'email address': 'email', phone: 'phone', mobile: 'phone', telephone: 'phone', 'phone number': 'phone', whatsapp: 'phone',
  company: 'company', business: 'company', organisation: 'company', organization: 'company', source: 'source', service: 'service', interest: 'service', tags: 'tags', tag: 'tags', notes: 'note', note: 'note',
};
export interface ImportResult { total: number; created: number; matched: number; invalid: { row: number; reason: string }[]; newLeads: number; committed: boolean }

/** Preview (commit=false) tells the user what would happen with no writes; commit=true applies it. Matching uses the same identity rules as live enquiries, so re-importing a file creates nothing new. */
export async function importContacts(a: Actor, csv: string, commit: boolean, opts: { asLeads?: boolean; source?: string; /** Start the "new lead" follow-ups for them. Off unless asked for: a list of old contacts must not be emailed by surprise. */ startFollowUps?: boolean } = {}): Promise<ImportResult> {
  if (!canWrite(a)) throw new CrmError(403, 'Your role is read-only.');
  if (csv.length > 2_000_000) throw new CrmError(413, 'File too large (2 MB max).');
  const rows = parseCsv(csv);
  if (rows.length < 2) throw new CrmError(400, 'The file needs a header row and at least one contact.');
  if (rows.length > 5001) throw new CrmError(400, 'Import at most 5,000 rows at a time.');
  const cols = rows[0].map((h) => HEADER_ALIASES[h.trim().toLowerCase()] ?? null);
  if (!cols.includes('email') && !cols.includes('phone')) throw new CrmError(400, 'The file needs an email or phone column.');
  const res: ImportResult = { total: rows.length - 1, created: 0, matched: 0, invalid: [], newLeads: 0, committed: commit };
  const source = opts.source && isSource(opts.source) ? opts.source : 'manual';
  const seen = new Set<string>();
  const country = await defaultCountry(a.orgId);
  for (let i = 1; i < rows.length; i++) {
    const rec: Record<string, string> = {};
    cols.forEach((c, j) => { if (c && rows[i][j] !== undefined) rec[c] = rows[i][j]; });
    const email = normEmail(rec.email), phone = normPhone(rec.phone, country);
    if (!email && !phone) { res.invalid.push({ row: i + 1, reason: rec.email || rec.phone ? 'Email or phone is not valid' : 'No email or phone' }); continue; }
    const key = email ?? phone!;
    if (seen.has(key)) { res.matched++; continue; }
    seen.add(key);
    const found = [email ? await contactByIdentity(a.orgId, 'email', email) : null, phone ? await contactByIdentity(a.orgId, 'phone', phone) : null];
    const exists = found.some((c) => c && !c.deletedAt);
    if (exists) res.matched++; else res.created++;
    if (!commit) continue;
    if (opts.asLeads) {
      const r = await recordEnquiry(a.orgId, { name: rec.name, email: rec.email, phone: rec.phone, source, service: rec.service, tags: rec.tags, company: rec.company, actorId: a.userId, quiet: !opts.startFollowUps });
      if (r.createdLead) res.newLeads++;
    } else {
      const c = await createContact(a, { name: rec.name, email: rec.email, phone: rec.phone, company: rec.company, tags: rec.tags, source });
      if (rec.note) await prisma.crmInteraction.create({ data: { orgId: a.orgId, contactId: c.id, kind: 'note', summary: rec.note.slice(0, 200), body: rec.note.slice(0, 4000), actorId: a.userId } });
    }
  }
  return res;
}

export async function exportCsv(a: Actor, entity: 'leads' | 'contacts'): Promise<string> {
  if (!atLeast(a.role, 'agent')) throw new CrmError(403, 'Not allowed');
  if (entity === 'contacts') {
    const all = await prisma.crmContact.findMany({ where: { AND: [{ orgId: a.orgId, deletedAt: null }, visible(a)] }, orderBy: { createdAt: 'asc' }, take: 20000, include: { companies: { take: 1, orderBy: { isPrimary: 'desc' }, select: { company: { select: { name: true } } } } } });
    return toCsv(['name', 'email', 'phone', 'company', 'status', 'source', 'tags', 'created'], all.map((c) => [c.name, c.email, c.phone, c.companies[0]?.company.name, c.status, c.source, (Array.isArray(c.tags) ? (c.tags as string[]) : []).join(';'), c.createdAt.toISOString()]));
  }
  const leads = await prisma.crmLead.findMany({ where: { orgId: a.orgId, deletedAt: null, contact: { deletedAt: null, ...visible(a) } }, orderBy: { createdAt: 'asc' }, take: 20000, include: { contact: { select: { name: true, email: true, phone: true } } } });
  return toCsv(['name', 'email', 'phone', 'service', 'source', 'status', 'qualification', 'priority', 'created', 'last_interaction'], leads.map((l) => [l.contact.name, l.contact.email, l.contact.phone, l.service, l.source, l.status, l.qualification, l.priority, l.createdAt.toISOString(), l.lastInteractionAt?.toISOString()]));
}

// ── Summary (the first dashboard: counts only, straight from the tables) ─────────────────────────────────────────────

export async function crmSummary(a: Actor) {
  const since = new Date(Date.now() - 7 * 86_400_000);
  const cw: Prisma.CrmContactWhereInput = { AND: [{ orgId: a.orgId, deletedAt: null }, visible(a)] };
  const lw: Prisma.CrmLeadWhereInput = { orgId: a.orgId, deletedAt: null, contact: { deletedAt: null, ...visible(a) } };
  const [contacts, customers, companies, leads, newLeads, open, qualified, converted, week, bySource, dupes] = await Promise.all([
    prisma.crmContact.count({ where: cw }), prisma.crmContact.count({ where: { AND: [cw, { status: 'customer' }] } }), prisma.crmCompany.count({ where: { orgId: a.orgId, deletedAt: null } }),
    prisma.crmLead.count({ where: lw }), prisma.crmLead.count({ where: { ...lw, status: 'new' } }), prisma.crmLead.count({ where: { ...lw, status: { in: [...OPEN_LEAD_STATUSES] } } }),
    prisma.crmLead.count({ where: { ...lw, status: 'qualified' } }), prisma.crmLead.count({ where: { ...lw, status: 'converted' } }), prisma.crmLead.count({ where: { ...lw, createdAt: { gte: since } } }),
    prisma.crmLead.groupBy({ by: ['source'], where: lw, _count: { _all: true } }),
    atLeast(a.role, 'manager') ? prisma.crmDuplicate.count({ where: { orgId: a.orgId, status: 'pending' } }) : Promise.resolve(null),
  ]);
  return { contacts, customers, companies, leads, newLeads, openLeads: open, qualifiedLeads: qualified, convertedLeads: converted, leadsLast7Days: week, conversionRate: leads ? Math.round((converted / leads) * 1000) / 10 : null, bySource: bySource.map((s) => ({ source: s.source, count: s._count._all })), pendingDuplicates: dupes };
}
