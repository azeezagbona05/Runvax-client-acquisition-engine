/**
 * The campaign contacts screen and the CRM keep one set of notes and tasks: the customer's. This is the only place the two meet.
 *
 * A note or task written on a campaign contact is saved on the CRM contact with the same email, who is added if they are new. Older ones stay in
 * CrmNote / CrmTask until a manager brings them over: the copy gets the SAME id, the original is kept and marked `movedAt`, and from then on the copy is used.
 * Nobody gains or loses sight of an older note that way. What was written on the campaign screen stays readable to those who can open that campaign
 * contact, and one that would become readable to a different colleague is left where it is unless the manager says otherwise.
 */
import { resolveAccess } from '../sales/access';
import { prisma } from '@/lib/prisma';
import { atLeast, isRole } from '@/lib/org/roles';
import type { CrmContext } from '../access';
import { crmCoreEnabled } from './flag';
import { contactByIdentity } from './identities';
import { normEmail, OPEN_LEAD_STATUSES } from './normalize';
import { canSeeAll, CrmError, linkCompany, logInteraction, resolveContact, visibleContacts, type Actor } from './service';
import { createTask, deleteTask, updateTask } from './tasks';

type Ctx = Pick<CrmContext, 'userId' | 'orgId' | 'ownerId'>;
export interface CampaignPersonRef { id: string; email: string; orgId: string | null }
export interface Link { contactId: string; /** This person may open the customer in the CRM. */ visible: boolean }
/** What people write themselves. Lines such as "Assigned to…" are about the campaign contact and stay with it. */
export const WRITTEN = ['note', 'call', 'email', 'whatsapp', 'meeting'];
const SAID: Record<string, string> = { email: 'Email: ', whatsapp: 'WhatsApp: ', meeting: 'Meeting: ' };
/** The CRM timeline counts emails and chats it handled itself, so what staff merely wrote down is kept as a note that says what it was. */
const asEntry = (kind: string, body: string) => ({ kind: kind === 'call' ? 'call' : 'note', body: `${SAID[kind] ?? ''}${body}` });
const NOTES = { in: ['note', 'call'] };

/** The person as a member of the CRM organization, or null when this workspace has no CRM to share with. The role is the one they hold there. */
export async function crmActor(ctx: Pick<Ctx, 'userId' | 'orgId'>): Promise<Actor | null> {
  if (!crmCoreEnabled() || !ctx.orgId) return null;
  const m = await prisma.membership.findFirst({ where: { orgId: ctx.orgId, userId: ctx.userId, status: 'active', org: { status: 'active' } }, select: { role: true } });
  return m && isRole(m.role) ? { orgId: ctx.orgId, userId: ctx.userId, role: m.role, access: await resolveAccess(ctx.orgId, ctx.userId, m.role) } : null;
}
/** For a record the campaign screen has already decided this person may change. */
const trusted = (a: Actor): Actor => ({ orgId: a.orgId, userId: a.userId, role: 'manager' });

const chunks = <T,>(rows: T[], n: number): T[][] => Array.from({ length: Math.ceil(rows.length / n) }, (_, i) => rows.slice(i * n, (i + 1) * n));

/** The live CRM contact of each email. */
async function contactsByEmail(orgId: string, emails: string[]): Promise<Map<string, { id: string; assigneeId: string | null }>> {
  const out = new Map<string, { id: string; assigneeId: string | null }>();
  for (const part of chunks(Array.from(new Set(emails)), 500)) {
    const [main, further] = await Promise.all([
      prisma.crmContact.findMany({ where: { orgId, deletedAt: null, emailNorm: { in: part } }, select: { id: true, assigneeId: true, emailNorm: true } }),
      prisma.crmContactIdentity.findMany({ where: { orgId, kind: 'email', norm: { in: part }, contact: { deletedAt: null } }, select: { norm: true, contact: { select: { id: true, assigneeId: true } } } }),
    ]);
    for (const f of further) out.set(f.norm, f.contact);
    for (const c of main) out.set(c.emailNorm!, c);
  }
  return out;
}

/** Which CRM contact each campaign contact is. A campaign contact of another organization is never matched. */
export async function linkContacts(a: Actor | null, people: CampaignPersonRef[]): Promise<Map<string, Link>> {
  const out = new Map<string, Link>();
  const mine = a ? people.filter((p) => !p.orgId || p.orgId === a.orgId) : [];
  if (!a || !mine.length) return out;
  const byEmail = await contactsByEmail(a.orgId, mine.map((p) => normEmail(p.email)).filter((e): e is string => !!e));
  const ids = Array.from(new Set(Array.from(byEmail.values(), (c) => c.id)));
  const seen = canSeeAll(a) ? new Set(ids) : new Set((await prisma.crmContact.findMany({ where: { id: { in: ids }, orgId: a.orgId, ...visibleContacts(a) }, select: { id: true } })).map((c) => c.id));
  for (const p of mine) { const c = byEmail.get(normEmail(p.email) ?? ''); if (c) out.set(p.id, { contactId: c.id, visible: seen.has(c.id) }); }
  return out;
}

// ── Reading ──────────────────────────────────────────────────────────────────────────────────────────────────────────

const taskFields = { id: true, contactId: true, title: true, dueAt: true, doneAt: true, assigneeId: true, createdAt: true } as const;
export type SharedTask = { id: string; contactId: string; title: string; dueAt: Date | null; doneAt: Date | null; assigneeId: string | null; createdAt: Date };

/** The CRM's tasks for these contacts, plus those brought over from the campaign screen (`moved`), whoever looks after the customer now. */
export async function sharedTasks(a: Actor | null, contactIds: string[], moved: string[], o: { done?: boolean; mine?: boolean; take?: number } = {}): Promise<SharedTask[]> {
  if (!a || (!contactIds.length && !moved.length)) return [];
  return prisma.crmContactTask.findMany({
    where: { AND: [{ orgId: a.orgId, contact: { deletedAt: null } }, { OR: [{ contactId: { in: contactIds } }, { id: { in: moved } }] }, ...(o.done === undefined ? [] : [{ doneAt: o.done ? { not: null } : null }]), ...(o.mine ? [{ OR: [{ assigneeId: a.userId }, { assigneeId: null }] }] : [])] },
    orderBy: o.done ? { doneAt: 'desc' } : [{ dueAt: 'asc' }, { createdAt: 'asc' }], take: o.take ?? 2000, select: taskFields,
  });
}
export async function sharedNotes(a: Actor | null, contactId: string | null, moved: string[]) {
  if (!a || (!contactId && !moved.length)) return [];
  return prisma.crmInteraction.findMany({ where: { orgId: a.orgId, OR: [...(contactId ? [{ contactId, kind: NOTES }] : []), { id: { in: moved } }] }, orderBy: { occurredAt: 'desc' }, take: 100, select: { id: true, kind: true, summary: true, body: true, actorId: true, occurredAt: true } });
}
export async function lastNotes(a: Actor | null, contactIds: string[]): Promise<Map<string, Date>> {
  if (!a || !contactIds.length) return new Map();
  const rows = await prisma.crmInteraction.groupBy({ by: ['contactId'], where: { orgId: a.orgId, contactId: { in: contactIds }, kind: NOTES }, _max: { occurredAt: true } });
  return new Map(rows.flatMap((r) => (r._max.occurredAt ? [[r.contactId, r._max.occurredAt] as const] : [])));
}

// ── Writing ──────────────────────────────────────────────────────────────────────────────────────────────────────────

export interface CampaignContactRow extends CampaignPersonRef { name: string | null; business: string | null }

/**
 * Where something written about this campaign contact goes. Null means the campaign screen keeps it itself: there is no CRM here, or the customer
 * was archived there, which writing a note must not undo.
 */
async function target(a: Actor | null, p: CampaignContactRow): Promise<Link | null> {
  if (!a || (p.orgId && p.orgId !== a.orgId)) return null;
  const known = (await linkContacts(a, [p])).get(p.id);
  if (known) return known;
  const email = normEmail(p.email);
  if (!email || (await contactByIdentity(a.orgId, 'email', email))) return null;
  // Someone on the team is working with them, so they become a contact. They have not enquired, so there is no enquiry, and nothing is sent.
  const { contact, created } = await resolveContact(a.orgId, { name: p.name, email: p.email, source: 'campaign', actorId: a.userId });
  if (created) {
    const owner = (await prisma.leadAssignment.findUnique({ where: { leadId: p.id }, select: { assigneeId: true } }))?.assigneeId;
    if (owner && (await prisma.membership.count({ where: { orgId: a.orgId, userId: owner, status: 'active' } }))) await prisma.crmContact.update({ where: { id: contact.id }, data: { assigneeId: owner } });
    if (p.business) await linkCompany(a.orgId, contact.id, { name: p.business });
  }
  return (await linkContacts(a, [p])).get(p.id) ?? null;
}

/** Save a note on the customer. False: the campaign screen has to keep it. */
export async function saveNote(ctx: Ctx, p: CampaignContactRow, kind: string, body: string): Promise<boolean> {
  const a = await crmActor(ctx), to = await target(a, p);
  if (!a || !to) return false;
  if (to.visible) { const e = asEntry(kind, body); await logInteraction(prisma, { orgId: a.orgId, contactId: to.contactId, kind: e.kind, summary: e.body.slice(0, 200), body: e.body, actorId: a.userId, refType: 'campaign_note', refId: p.id }); return true; }
  // A colleague looks after this customer in the CRM. Saved here as well, so the person who wrote it can still read it.
  const row = await prisma.crmNote.create({ data: { ownerId: ctx.ownerId, orgId: a.orgId, leadId: p.id, authorId: a.userId, kind, body } });
  await copyNotes(a.orgId, [{ ...row, contactId: to.contactId }]);
  return true;
}

/** Save a task on the customer. Null: the campaign screen has to keep it. */
export async function saveTask(ctx: Ctx, p: CampaignContactRow, t: { title: string; dueAt: Date | null; assigneeId: string | null }): Promise<string | null> {
  const a = await crmActor(ctx), to = await target(a, p);
  if (!a || !to) return null;
  if (to.visible) return (await createTask(trusted(a), { contactId: to.contactId, title: t.title, dueAt: t.dueAt, assigneeId: t.assigneeId, source: 'campaign' })).id;
  const row = await prisma.crmTask.create({ data: { ownerId: ctx.ownerId, orgId: a.orgId, leadId: p.id, createdBy: a.userId, ...t } });
  await copyTasks(a.orgId, [{ ...row, contactId: to.contactId }]);
  return row.id;
}

type TaskPatch = { done?: boolean; title?: string; dueAt?: Date | null; assigneeId?: string | null };
/** `original` is the campaign screen's own row, already checked against its own rules; without one, the CRM's rules decide. */
export async function changeSharedTask(ctx: Ctx, id: string, patch: TaskPatch | 'delete', original: { mayEdit: (t: { createdById: string | null; assigneeId: string | null }) => boolean } | null): Promise<void> {
  const a = await crmActor(ctx);
  if (!a) throw new CrmError(404, 'Task not found.');
  let who = a;
  if (original) {
    const t = await prisma.crmContactTask.findFirst({ where: { id, orgId: a.orgId }, select: { createdById: true, assigneeId: true } });
    if (!t) throw new CrmError(404, 'Task not found.');
    const edits = patch === 'delete' || Object.keys(patch).some((k) => k !== 'done');
    if (edits && !original.mayEdit(patch === 'delete' ? { ...t, assigneeId: null } : t)) throw new CrmError(403, 'Only the person who made or owns this task, or an admin, can change it.');
    who = trusted(a);
  }
  if (patch === 'delete') await deleteTask(who, id); else await updateTask(who, id, patch);
}

// ── Bringing older ones over ─────────────────────────────────────────────────────────────────────────────────────────

interface NoteRow { id: string; leadId: string; authorId: string; kind: string; body: string; createdAt: Date; contactId: string }
interface TaskRow { id: string; leadId: string | null; title: string; dueAt: Date | null; assigneeId: string | null; doneAt: Date | null; doneBy: string | null; createdBy: string; createdAt: Date; contactId: string }

/** The copies and the marks are one transaction, and the shared id makes a second copy impossible. */
async function copyNotes(orgId: string, rows: NoteRow[]): Promise<number> {
  return prisma.$transaction(async (tx) => {
    const ids = rows.map((r) => r.id);
    const free = new Set((await tx.crmNote.findMany({ where: { id: { in: ids }, movedAt: null }, select: { id: true } })).map((r) => r.id));
    const take = rows.filter((r) => free.has(r.id));
    if (!take.length) return 0;
    await tx.crmNote.updateMany({ where: { id: { in: take.map((r) => r.id) } }, data: { movedAt: new Date() } });
    await tx.crmInteraction.createMany({ skipDuplicates: true, data: take.map((r) => { const e = asEntry(r.kind, r.body); return { id: r.id, orgId, contactId: r.contactId, kind: e.kind, summary: e.body.slice(0, 200), body: e.body, actorId: r.authorId, refType: 'campaign_note', refId: r.leadId, occurredAt: r.createdAt }; }) });
    // Only ever forward, as when a note is added by hand.
    const last = new Map<string, Date>(); for (const r of take) if (!last.has(r.contactId) || last.get(r.contactId)! < r.createdAt) last.set(r.contactId, r.createdAt);
    for (const [contactId, at] of Array.from(last)) {
      const older = { OR: [{ lastInteractionAt: null }, { lastInteractionAt: { lt: at } }] };
      await tx.crmContact.updateMany({ where: { id: contactId, orgId, ...older }, data: { lastInteractionAt: at } });
      await tx.crmLead.updateMany({ where: { orgId, contactId, status: { in: [...OPEN_LEAD_STATUSES] }, ...older }, data: { lastInteractionAt: at } });
    }
    return take.length;
  }, { timeout: 20_000 });
}

async function copyTasks(orgId: string, rows: TaskRow[]): Promise<number> {
  const people = Array.from(new Set(rows.map((r) => r.assigneeId).filter((x): x is string => !!x)));
  const here = new Set((await prisma.membership.findMany({ where: { orgId, userId: { in: people }, status: 'active' }, select: { userId: true } })).map((m) => m.userId));
  return prisma.$transaction(async (tx) => {
    const free = new Set((await tx.crmTask.findMany({ where: { id: { in: rows.map((r) => r.id) }, movedAt: null }, select: { id: true } })).map((r) => r.id));
    const take = rows.filter((r) => free.has(r.id));
    if (!take.length) return 0;
    await tx.crmTask.updateMany({ where: { id: { in: take.map((r) => r.id) } }, data: { movedAt: new Date() } });
    await tx.crmContactTask.createMany({ skipDuplicates: true, data: take.map((r) => ({ id: r.id, orgId, contactId: r.contactId, title: r.title, source: 'campaign', dueAt: r.dueAt, assigneeId: r.assigneeId && here.has(r.assigneeId) ? r.assigneeId : null, doneAt: r.doneAt, doneById: r.doneBy, createdById: r.createdBy, createdAt: r.createdAt })) });
    return take.length;
  }, { timeout: 20_000 });
}

export interface BroughtOver { notes: number; tasks: number; /** Nobody in the CRM has that email. */ unmatched: number; /** A different colleague looks after the customer in the CRM. */ held: number; /** Time ran out: run it again for the rest. */ more: boolean }

/** Copy the older notes and tasks to the customers they are about. Safe to run again. */
export async function bringOverRecords(a: Actor, o: { includeHeld?: boolean; until?: number } = {}): Promise<BroughtOver> {
  if (!atLeast(a.role, 'manager')) throw new CrmError(403, 'Only managers and above can bring in records.');
  const owner = (await prisma.organization.findUnique({ where: { id: a.orgId }, select: { legacyOwnerUserId: true } }))?.legacyOwnerUserId;
  const where = { movedAt: null, OR: [{ orgId: a.orgId }, ...(owner ? [{ orgId: null, ownerId: owner }] : [])] };
  const lead = { select: { id: true, email: true, orgId: true, assignment: { select: { assigneeId: true } } } } as const;
  const out: BroughtOver = { notes: 0, tasks: 0, unmatched: 0, held: 0, more: false };
  const PAGE = 200;
  const pass = async <R extends { id: string; lead: { id: string; email: string; orgId: string | null; assignment: { assigneeId: string } | null } | null }>(page: (after: string) => Promise<R[]>, copy: (rows: (R & { contactId: string })[]) => Promise<number>) => {
    let done = 0;
    for (let after = ''; ;) {
      if (o.until && Date.now() > o.until) { out.more = true; return done; }
      const rows = await page(after);
      if (!rows.length) return done;
      after = rows[rows.length - 1].id;
      const ours = rows.filter((r) => r.lead && (!r.lead.orgId || r.lead.orgId === a.orgId));
      const known = await contactsByEmail(a.orgId, ours.map((r) => normEmail(r.lead!.email)).filter((e): e is string => !!e));
      const ready: (R & { contactId: string })[] = [];
      for (const r of ours) {
        const c = known.get(normEmail(r.lead!.email) ?? ''), who = r.lead!.assignment?.assigneeId ?? null;
        if (!c) out.unmatched++;
        else if (who && who !== c.assigneeId && !o.includeHeld) out.held++;
        else ready.push({ ...r, contactId: c.id });
      }
      if (ready.length) done += await copy(ready);
      if (rows.length < PAGE) return done;
    }
  };
  out.notes = await pass((after) => prisma.crmNote.findMany({ where: { AND: [where, { kind: { in: WRITTEN }, id: { gt: after } }] }, orderBy: { id: 'asc' }, take: PAGE, include: { lead } }), (rows) => copyNotes(a.orgId, rows));
  out.tasks = await pass((after) => prisma.crmTask.findMany({ where: { AND: [where, { leadId: { not: null }, id: { gt: after } }] }, orderBy: { id: 'asc' }, take: PAGE, include: { lead } }), (rows) => copyTasks(a.orgId, rows));
  return out;
}
