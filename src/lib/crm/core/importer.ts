/**
 * Bringing a spreadsheet into the CRM. Every column is either matched to a field or listed as left out, and every row that is skipped or
 * changed on the way in is reported. Matching people uses the same rules as live enquiries, so bringing the same file in again adds nobody.
 *
 * A large file is brought in a slice at a time: the screen asks for the next slice, and the hourly job finishes it if the screen was closed.
 */
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { atLeast, isRole } from '@/lib/org/roles';
import { recordAuditSafe } from '@/lib/audit/service';
import { cleanText, isContactStatus, isSource, LEAD_SOURCES, normEmail, normPhone, parseCsv, validateCustom, type FieldDef } from './normalize';
import { canWrite, CrmError, customDefs, defaultCountry, ensureCompany, recordEnquiry, type Actor } from './service';
import { createContact } from './queries';

export const MAX_ROWS = 5000, MAX_CHARS = 2_000_000;
const SLICE = 25, AT_ONCE = 6, LOCK_MS = 60_000, KEEP_PROBLEMS = 300;

const ALIASES: Record<string, string> = {
  name: 'name', 'full name': 'name', fullname: 'name', contact: 'name', 'contact name': 'name', 'first name': 'firstName', firstname: 'firstName', 'given name': 'firstName', 'last name': 'lastName', lastname: 'lastName', surname: 'lastName', 'family name': 'lastName',
  email: 'email', 'e-mail': 'email', 'email address': 'email', phone: 'phone', mobile: 'phone', telephone: 'phone', 'phone number': 'phone', 'mobile number': 'phone', whatsapp: 'phone',
  company: 'company', business: 'company', organisation: 'company', organization: 'company', 'company name': 'company', address: 'address', source: 'source', service: 'service', interest: 'service', tags: 'tags', tag: 'tags', notes: 'note', note: 'note', status: 'status',
};
const LABELS: Record<string, string> = { name: 'Name', firstName: 'First name', lastName: 'Last name', email: 'Email', phone: 'Phone', company: 'Company', address: 'Address', tags: 'Tags', note: 'Note', source: 'Source', service: 'Service', status: 'Status' };
/** Only an enquiry has a service; only a contact list carries lead, customer or inactive. */
const fits = (target: string, asLeads: boolean) => (target === 'service' ? asLeads : target === 'status' ? !asLeads : target in LABELS);

export interface ImportOptions { asLeads?: boolean; source?: string; /** Start the "new lead" follow-ups for them. Off unless asked for: a list of old contacts must not be emailed by surprise. */ startFollowUps?: boolean; /** One target per column; '' leaves the column out. Missing: worked out from the headings. */ mapping?: string[] }
export interface Problem { row: number; reason: string }
export interface ImportResult {
  total: number; created: number; matched: number; newLeads: number; committed: boolean;
  /** Rows not brought in. */ invalid: Problem[];
  /** Rows brought in with something left out or joined. */ warnings: Problem[];
  columns: { header: string; target: string; sample: string }[]; targets: { id: string; label: string }[];
}
interface Defs { contact: FieldDef[]; lead: FieldDef[] }
interface Row { n: number; rec: Record<string, string>; custom: Record<string, string | number | boolean>; leadCustom: Record<string, string | number | boolean>; email: string | null; phone: string | null; /** The same person as an earlier row. */ repeat: boolean }

const targetsFor = (d: Defs, asLeads: boolean) => [
  ...Object.entries(LABELS).filter(([id]) => fits(id, asLeads)).map(([id, label]) => ({ id, label })),
  ...d.contact.map((f) => ({ id: `custom:${f.key}`, label: f.label })),
  ...(asLeads ? d.lead.map((f) => ({ id: `lead:${f.key}`, label: `${f.label} (enquiry)` })) : []),
];

function guess(header: string[], d: Defs, asLeads: boolean): string[] {
  const used = new Set<string>();
  return header.map((h) => {
    const t = h.trim().toLowerCase(), same = (f: FieldDef) => f.label.trim().toLowerCase() === t || f.key === t;
    const alias = ALIASES[t.replace(/_/g, ' ')], c = d.contact.find(same), l = asLeads ? d.lead.find((f) => same(f) || `${f.label.trim().toLowerCase()} (enquiry)` === t) : undefined;
    const target = alias && fits(alias, asLeads) ? alias : c ? `custom:${c.key}` : l ? `lead:${l.key}` : '';
    if (!target || used.has(target)) return '';
    used.add(target); return target;
  });
}

/** Spreadsheet programs in many countries separate columns with semicolons, and a paste from a sheet uses tabs. */
function separator(csv: string): ',' | ';' | '\t' {
  const line = csv.slice(0, 5000).split(/[\r\n]/).find((l) => l.trim()) ?? '', n = (c: string) => line.split(c).length;
  return n(';') > n(',') && n(';') >= n('\t') ? ';' : n('\t') > n(',') ? '\t' : ',';
}
/** Our own export puts an apostrophe before =, +, - and @ so a spreadsheet does not run it. */
const cell = (v: string | undefined) => (v ?? '').trim().replace(/^'(?=[=+\-@])/, '');
const pick = (options: unknown, v: string) => (Array.isArray(options) ? options.map(String).find((o) => o.toLowerCase() === v.toLowerCase()) : undefined) ?? v;

interface Sheet { columns: ImportResult['columns']; targets: ImportResult['targets']; mapping: string[]; rows: Row[]; total: number; skipped: Problem[]; warnings: Problem[] }
async function read(orgId: string, csv: string, o: ImportOptions): Promise<Sheet> {
  if (csv.length > MAX_CHARS) throw new CrmError(413, 'File too large (2 MB max).');
  const grid = parseCsv(csv, separator(csv));
  if (grid.length < 2) throw new CrmError(400, 'The file needs a header row and at least one contact.');
  if (grid.length > MAX_ROWS + 1) throw new CrmError(400, 'Import at most 5,000 rows at a time.');
  const asLeads = !!o.asLeads, header = grid[0];
  const [contact, lead, country] = await Promise.all([customDefs(orgId, 'contact'), customDefs(orgId, 'lead'), defaultCountry(orgId)]);
  const defs = { contact, lead }, targets = targetsFor(defs, asLeads), known = new Map(targets.map((t) => [t.id, t.label]));
  const mapping = o.mapping ? header.map((_, i) => o.mapping![i] ?? '') : guess(header, defs, asLeads);
  const used = new Set<string>();
  for (const t of mapping) {
    if (!t) continue;
    if (!known.has(t)) throw new CrmError(400, 'One of the columns is matched to a field that does not exist.');
    if (used.has(t)) throw new CrmError(400, `Two columns are matched to ${known.get(t)}. Choose one.`);
    used.add(t);
  }
  const width = Math.max(header.length, ...grid.slice(1).map((r) => r.length));
  const columns = header.map((h, i) => ({ header: h.trim() || `Column ${i + 1}`, target: mapping[i], sample: cell(grid.slice(1).find((r) => cell(r[i]))?.[i]).slice(0, 60) }));
  const out: Sheet = { columns, targets, mapping, rows: [], total: grid.length - 1, skipped: [], warnings: [] };
  if (!mapping.includes('email') && !mapping.includes('phone')) {
    // The sheet goes with the refusal, so the screen can show the columns and one can be chosen.
    throw Object.assign(new CrmError(400, 'The file needs an email or phone column.'), { sheet: out });
  }
  const seen = new Set<string>();
  for (let i = 1; i < grid.length; i++) {
    const rec: Record<string, string> = {}, c: Record<string, string> = {}, l: Record<string, string> = {}, warn = (reason: string) => out.warnings.push({ row: i + 1, reason });
    mapping.forEach((t, j) => {
      const v = t ? cell(grid[i][j]) : ''; if (!v) return;
      if (t.startsWith('custom:')) { const k = t.slice(7); c[k] = pick(contact.find((f) => f.key === k)?.options, v); }
      else if (t.startsWith('lead:')) { const k = t.slice(5); l[k] = pick(lead.find((f) => f.key === k)?.options, v); }
      else rec[t] = v;
    });
    if (width > header.length && grid[i].slice(header.length).some((x) => x.trim())) warn('This row has more columns than the headings, so the extra ones were left out');
    if (!rec.name && (rec.firstName || rec.lastName)) rec.name = [rec.firstName, rec.lastName].filter(Boolean).join(' ');
    const email = normEmail(rec.email), phone = normPhone(rec.phone, country);
    if (!email && !phone) { out.skipped.push({ row: i + 1, reason: rec.email || rec.phone ? 'Email or phone is not valid' : 'No email or phone' }); continue; }
    if (rec.email && !email) { warn(`"${rec.email.slice(0, 60)}" is not a valid email, so it was left out`); delete rec.email; }
    if (rec.phone && !phone) { warn(`"${rec.phone.slice(0, 40)}" is not a valid phone number, so it was left out`); delete rec.phone; }
    if (rec.source) { const s = rec.source.toLowerCase().replace(/[\s-]+/g, '_'); if (isSource(s)) rec.source = s; else { warn(`Source "${rec.source.slice(0, 40)}" is not one of yours (${LEAD_SOURCES.join(', ')}), so it was left out`); delete rec.source; } }
    if (rec.status) { const s = rec.status.toLowerCase(); if (isContactStatus(s)) rec.status = s; else { warn(`Status "${rec.status.slice(0, 40)}" is not lead, customer or inactive, so it was left out`); delete rec.status; } }
    const cv = validateCustom(contact, c), lv = validateCustom(lead, l);
    for (const e of [...cv.errors, ...lv.errors]) warn(`${e}, so it was left out`);
    const keys = [email && `e:${email}`, phone && `p:${phone}`].filter((k): k is string => !!k), repeat = keys.some((k) => seen.has(k));
    keys.forEach((k) => seen.add(k));
    if (repeat) warn('Same email or phone as an earlier row, so it was joined to that person');
    out.rows.push({ n: i + 1, rec, custom: cv.value, leadCustom: lv.value, email, phone, repeat });
  }
  return out;
}

/** Which of these people the CRM already has, asked a few hundred at a time. */
async function already(orgId: string, rows: Row[]): Promise<(r: Row) => boolean> {
  const have = new Set<string>();
  for (let i = 0; i < rows.length; i += 500) {
    const part = rows.slice(i, i + 500), emails = part.map((r) => r.email).filter((x): x is string => !!x), phones = part.map((r) => r.phone).filter((x): x is string => !!x);
    const [main, more] = await Promise.all([
      prisma.crmContact.findMany({ where: { orgId, deletedAt: null, OR: [{ emailNorm: { in: emails } }, { phoneNorm: { in: phones } }] }, select: { emailNorm: true, phoneNorm: true } }),
      prisma.crmContactIdentity.findMany({ where: { orgId, contact: { deletedAt: null }, OR: [{ kind: 'email', norm: { in: emails } }, { kind: 'phone', norm: { in: phones } }] }, select: { kind: true, norm: true } }),
    ]);
    for (const c of main) { if (c.emailNorm) have.add(`e:${c.emailNorm}`); if (c.phoneNorm) have.add(`p:${c.phoneNorm}`); }
    for (const x of more) have.add(`${x.kind === 'email' ? 'e' : 'p'}:${x.norm}`);
  }
  return (r) => (!!r.email && have.has(`e:${r.email}`)) || (!!r.phone && have.has(`p:${r.phone}`));
}

/** One row. What the CRM already holds is kept: a file only fills blanks and adds tags. Doing a row twice changes nothing more. */
async function bring(a: Actor, r: Row, o: ImportOptions, ref?: string): Promise<{ created: boolean; lead: boolean }> {
  const { rec } = r, source = rec.source ?? (o.source && isSource(o.source) ? o.source : 'manual');
  let contactId: string, leadId: string | null = null, created: boolean, lead = false;
  if (o.asLeads && !r.repeat) {
    const e = await recordEnquiry(a.orgId, { name: rec.name, email: rec.email, phone: rec.phone, source, sourceRef: ref ? `${ref}:${r.n}` : null, service: rec.service, tags: rec.tags, company: rec.company, custom: r.leadCustom, actorId: a.userId, quiet: !o.startFollowUps });
    contactId = e.contactId; leadId = e.leadId; created = e.createdContact; lead = e.createdLead;
  } else ({ id: contactId, created } = await createContact(a, { name: rec.name, email: rec.email, phone: rec.phone, company: rec.company, tags: rec.tags, source }));

  if (rec.address || Object.keys(r.custom).length || (rec.status && created)) {
    const c = await prisma.crmContact.findUniqueOrThrow({ where: { id: contactId }, select: { address: true, custom: true } });
    const had = (c.custom as Record<string, unknown> | null) ?? {}, more = Object.fromEntries(Object.entries(r.custom).filter(([k]) => had[k] === undefined || had[k] === null || had[k] === ''));
    const data: Prisma.CrmContactUpdateInput = { ...(rec.address && !c.address ? { address: cleanText(rec.address, 400) } : {}), ...(Object.keys(more).length ? { custom: { ...had, ...more } as Prisma.InputJsonObject } : {}), ...(rec.status && created ? { status: rec.status } : {}) };
    if (Object.keys(data).length) await prisma.crmContact.update({ where: { id: contactId }, data });
  }
  if (rec.note) {
    const body = rec.note.slice(0, 4000);
    if (!(await prisma.crmInteraction.findFirst({ where: { orgId: a.orgId, contactId, kind: 'note', body }, select: { id: true } }))) await prisma.crmInteraction.create({ data: { orgId: a.orgId, contactId, leadId, kind: 'note', summary: body.slice(0, 200), body, actorId: a.userId } });
  }
  return { created, lead };
}

interface Tally { created: number; matched: number; newLeads: number; failed: Problem[] }
async function bringAll(a: Actor, rows: Row[], o: ImportOptions, ref?: string): Promise<Tally> {
  const t: Tally = { created: 0, matched: 0, newLeads: 0, failed: [] };
  // Companies first and one by one, so two people from a new company do not each make it.
  for (const name of Array.from(new Set(rows.map((r) => cleanText(r.rec.company, 200)).filter((x): x is string => !!x)))) await ensureCompany(a.orgId, { name });
  const one = async (r: Row) => {
    let res: { created: boolean; lead: boolean };
    try { res = await bring(a, r, o, ref).catch((e) => { if (e instanceof CrmError) throw e; return bring(a, r, o, ref); }); }
    catch (e) {
      if (!(e instanceof CrmError)) { await prisma.$queryRaw`SELECT 1`; console.error('[crm-import] row failed:', e instanceof Error ? e.message.slice(-160) : 'error'); } // the database itself being away stops the slice, so it is tried again later
      t.failed.push({ row: r.n, reason: e instanceof CrmError ? e.message : 'This row could not be saved' }); return;
    }
    if (res.created) t.created++; else t.matched++;
    if (res.lead) t.newLeads++;
  };
  const first = rows.filter((r) => !r.repeat);
  for (let i = 0; i < first.length; i += AT_ONCE) await Promise.all(first.slice(i, i + AT_ONCE).map(one));
  for (const r of rows.filter((x) => x.repeat)) await one(r);
  return t;
}

/** Preview (commit=false) says what would happen and writes nothing; commit=true does it all in one go, for files small enough. */
export async function importContacts(a: Actor, csv: string, commit: boolean, opts: ImportOptions = {}): Promise<ImportResult> {
  if (!canWrite(a)) throw new CrmError(403, 'Your role is read-only.');
  const s = await read(a.orgId, csv, opts), base = { total: s.total, columns: s.columns, targets: s.targets, warnings: s.warnings, committed: commit };
  if (commit) { const t = await bringAll(a, s.rows, opts); return { ...base, created: t.created, matched: t.matched, newLeads: t.newLeads, invalid: [...s.skipped, ...t.failed] }; }
  const known = await already(a.orgId, s.rows), created = s.rows.filter((r) => !r.repeat && !known(r)).length;
  return { ...base, created, matched: s.rows.length - created, newLeads: 0, invalid: s.skipped };
}

/** What the screen needs when no column looks like an email or phone: the headings, so a person can point to the right one. */
export async function previewImport(a: Actor, csv: string, opts: ImportOptions): Promise<ImportResult & { needs?: string }> {
  try { return await importContacts(a, csv, false, opts); }
  catch (e) {
    const s = (e as { sheet?: Sheet }).sheet; if (!s || !(e instanceof CrmError)) throw e;
    return { total: s.total, created: 0, matched: 0, newLeads: 0, committed: false, invalid: [], warnings: [], columns: s.columns, targets: s.targets, needs: e.message };
  }
}

// ── In the background ────────────────────────────────────────────────────────────────────────────────────────────────

const PUBLIC = { id: true, status: true, total: true, done: true, created: true, matched: true, newLeads: true, problemCount: true, problems: true, error: true, options: true, createdAt: true, finishedAt: true } as const;
type Public = Prisma.CrmImportGetPayload<{ select: typeof PUBLIC }>;
const present = ({ options, ...j }: Public) => ({ ...j, asLeads: (options as ImportOptions).asLeads === true });
const manage = (a: Actor) => { if (!atLeast(a.role, 'manager')) throw new CrmError(403, 'Only managers and above can import.'); };

export async function startImport(a: Actor, csv: string, opts: ImportOptions) {
  manage(a);
  const s = await read(a.orgId, csv, opts); // refuses a bad file before anything is kept
  const busy = await prisma.crmImport.findFirst({ where: { orgId: a.orgId, status: 'running' }, select: { id: true } });
  if (busy) throw new CrmError(409, 'Another file is still being imported. Wait for it to finish, or stop it.');
  const problems = [...s.skipped, ...s.warnings].sort((x, y) => x.row - y.row);
  const options = { mapping: s.mapping, asLeads: !!opts.asLeads, source: opts.source ?? null, startFollowUps: !!opts.startFollowUps };
  const job = await prisma.crmImport.create({ data: { orgId: a.orgId, userId: a.userId, csv, options, total: s.rows.length, problemCount: problems.length, problems: problems.slice(0, KEEP_PROBLEMS) as unknown as Prisma.InputJsonValue }, select: PUBLIC });
  return present(job);
}

/** The file being imported now, or the last one from the past day. */
export async function currentImport(a: Actor) {
  manage(a);
  const j = await prisma.crmImport.findFirst({ where: { orgId: a.orgId, OR: [{ status: 'running' }, { createdAt: { gt: new Date(Date.now() - 86_400_000) } }] }, orderBy: { createdAt: 'desc' }, select: PUBLIC });
  return j ? present(j) : null;
}
export async function getImport(a: Actor, id: string) {
  manage(a);
  const j = await prisma.crmImport.findFirst({ where: { id, orgId: a.orgId }, select: PUBLIC });
  if (!j) throw new CrmError(404, 'Import not found');
  return present(j);
}
/** Stops it where it is. People already brought in stay. */
export async function cancelImport(a: Actor, id: string) {
  await getImport(a, id);
  await prisma.crmImport.updateMany({ where: { id, orgId: a.orgId, status: 'running' }, data: { status: 'cancelled', csv: '', finishedAt: new Date(), lockedAt: null } });
  return getImport(a, id);
}

/** Work through the next rows for up to `budgetMs`. Only one worker at a time, and a worker that vanished is replaced after a minute. */
export async function workImport(id: string, budgetMs: number): Promise<void> {
  const until = Date.now() + budgetMs, now = new Date();
  const mine = await prisma.crmImport.updateMany({ where: { id, status: 'running', OR: [{ lockedAt: null }, { lockedAt: { lt: new Date(now.getTime() - LOCK_MS) } }] }, data: { lockedAt: now } });
  if (!mine.count) return;
  const job = await prisma.crmImport.findUniqueOrThrow({ where: { id } });
  const end = (status: 'done' | 'failed', error?: string) => prisma.crmImport.updateMany({ where: { id, status: 'running' }, data: { status, csv: '', finishedAt: new Date(), lockedAt: null, error: error ?? null } });
  const m = await prisma.membership.findFirst({ where: { orgId: job.orgId, userId: job.userId, status: 'active' }, select: { role: true } });
  if (!m || !isRole(m.role) || !atLeast(m.role, 'manager')) { await end('failed', 'The person who started this can no longer import, so it was stopped.'); return; }
  const a: Actor = { orgId: job.orgId, userId: job.userId, role: m.role }, o = job.options as unknown as ImportOptions;
  try {
    const { rows } = await read(a.orgId, job.csv, { ...o, source: o.source ?? undefined });
    let done = job.done, problems = (job.problems as unknown as Problem[] | null) ?? [];
    while (done < rows.length && Date.now() < until) {
      const slice = rows.slice(done, done + SLICE), t = await bringAll(a, slice, { ...o, source: o.source ?? undefined }, `import:${id}`);
      problems = [...problems, ...t.failed].slice(0, KEEP_PROBLEMS);
      const saved = await prisma.crmImport.updateMany({ where: { id, status: 'running', done }, data: { done: done + slice.length, created: { increment: t.created }, matched: { increment: t.matched }, newLeads: { increment: t.newLeads }, problemCount: { increment: t.failed.length }, problems: problems as unknown as Prisma.InputJsonValue, lockedAt: new Date(), error: null } });
      if (!saved.count) return; // stopped by a person
      done += slice.length;
    }
    if (done < rows.length) { await prisma.crmImport.updateMany({ where: { id, status: 'running' }, data: { lockedAt: null } }); return; }
    if ((await end('done')).count) {
      const f = await prisma.crmImport.findUniqueOrThrow({ where: { id }, select: PUBLIC });
      await recordAuditSafe(prisma, { orgId: a.orgId, actorType: 'user', actorId: a.userId, action: 'crm.imported', targetType: 'crm_contact', description: `Imported ${f.created} new customer record${f.created === 1 ? '' : 's'} from a file`, meta: { rows: f.total, created: f.created, matched: f.matched, leads: f.newLeads, followUps: !!o.startFollowUps }, dedupeKey: `crmimport:${id}` });
    }
  } catch (e) {
    if (e instanceof CrmError) { await end('failed', e.message); return; } // the fields changed under it
    console.error('[crm-import]', e instanceof Error ? e.message.slice(0, 160) : 'error');
    await prisma.crmImport.updateMany({ where: { id, status: 'running' }, data: { lockedAt: null, error: 'It was interrupted and will carry on by itself.' } }).catch(() => null);
  }
}

/** Finish files whose screen was closed. */
export async function sweepImports(budgetMs: number): Promise<number> {
  const until = Date.now() + budgetMs;
  const jobs = await prisma.crmImport.findMany({ where: { status: 'running' }, orderBy: { updatedAt: 'asc' }, take: 10, select: { id: true } });
  let n = 0;
  for (const j of jobs) { if (Date.now() >= until) break; await workImport(j.id, Math.max(1000, Math.floor((until - Date.now()) / (jobs.length - n)))); n++; }
  return n;
}
