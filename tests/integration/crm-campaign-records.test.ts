/** Campaign notes and tasks live with the CRM customer: writing, reading, who may see what, and bringing older ones over. Real disposable MySQL. */
import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import { NextRequest } from 'next/server';
let uid = 'cr_owner', org = '';
vi.mock('@/lib/requireUser', () => ({ requireVerifiedUser: async () => ({ ok: true, userId: uid }), requireUser: async () => ({ ok: true, userId: uid }) }));
import { prisma } from '@/lib/prisma';
import * as contact from '@/app/api/crm/contacts/[id]/route';
import * as contacts from '@/app/api/crm/contacts/route';
import * as notes from '@/app/api/crm/contacts/[id]/notes/route';
import * as tasks from '@/app/api/crm/tasks/route';
import * as taskOne from '@/app/api/crm/tasks/[id]/route';
import * as today from '@/app/api/crm/today/route';
import * as existing from '@/app/api/crm-core/import-existing/route';
import { listTasks } from '@/lib/crm/core/tasks';
import { contactTimeline, type Actor } from '@/lib/crm/core/service';
import { bringOverRecords } from '@/lib/crm/core/campaignRecords';

const U = { o: 'cr_owner', a: 'cr_ann', b: 'cr_bob', v: 'cr_view' }, DAY = 86_400_000;
let ORG = '', OTHER = '', C = '', CX = '';
const as = (id: string, o = ORG) => { uid = id; org = o; };
const req = (b?: unknown, m = 'POST', url = '/x') => new NextRequest(`http://x${url}`, { ...(b === undefined ? {} : { method: m, body: JSON.stringify(b) }), headers: { 'x-org-id': org, cookie: `rvx_org=${org}` } } as never);
const p = (id: string) => ({ params: { id } });
const act = (userId = U.o, role: Actor['role'] = 'owner'): Actor => ({ orgId: ORG, userId, role });
let n = 0;
const lead = async (email: string, o: { orgId?: string | null; campaignId?: string; to?: string; business?: string } = {}) => {
  const l = await prisma.outreachLead.create({ data: { campaignId: o.campaignId ?? C, userId: U.o, orgId: o.orgId === undefined ? ORG : o.orgId, email, name: email.split('@')[0], business: o.business ?? null, token: `cr_${++n}`, status: 'sent', sentAt: new Date(Date.now() - 9 * DAY) } });
  if (o.to) await prisma.leadAssignment.create({ data: { ownerId: U.o, orgId: ORG, leadId: l.id, assigneeId: o.to } });
  return l.id;
};
const person = (email: string, assigneeId: string | null = null, orgId = ORG) => prisma.crmContact.create({ data: { orgId, name: email, email, emailNorm: email, assigneeId } });
const oldNote = (leadId: string, body: string, kind = 'note', at = new Date(Date.now() - 5 * DAY)) => prisma.crmNote.create({ data: { ownerId: U.o, orgId: ORG, leadId, authorId: U.b, kind, body, createdAt: at } });
const oldTask = (leadId: string, title: string, o: object = {}) => prisma.crmTask.create({ data: { ownerId: U.o, orgId: ORG, leadId, title, createdBy: U.b, ...o } });
const panel = async (id: string) => (await (await contact.GET(req(), p(id))).json()) as { crmContactId: string | null; tasks: { id: string; title: string; doneAt: string | null }[]; timeline: { kind: string; text: string }[] };
const say = async (id: string, body: string, kind = 'note') => (await notes.POST(req({ kind, body }), p(id))).status;

beforeAll(async () => {
  process.env.ORG_SCOPED_READS = '1';
  for (const id of Object.values(U)) await prisma.user.create({ data: { id, email: `${id}@t.test`, name: id, emailVerified: new Date(), plan: 'pro' } });
  ORG = (await prisma.organization.create({ data: { name: 'One', slug: 'cr-one', kind: 'business', createdById: U.o } })).id;
  OTHER = (await prisma.organization.create({ data: { name: 'Two', slug: 'cr-two', kind: 'business', createdById: U.o } })).id;
  for (const [u, role] of [[U.o, 'owner'], [U.a, 'agent'], [U.b, 'agent'], [U.v, 'viewer']] as const) await prisma.membership.create({ data: { orgId: ORG, userId: u, role } });
  await prisma.membership.create({ data: { orgId: OTHER, userId: U.o, role: 'owner' } });
  C = (await prisma.outreachCampaign.create({ data: { userId: U.o, orgId: ORG, name: 'A', subject: 's', body: 'b' } })).id;
  CX = (await prisma.outreachCampaign.create({ data: { userId: U.o, orgId: OTHER, name: 'X', subject: 's', body: 'b' } })).id;
});
afterAll(() => { delete process.env.ORG_SCOPED_READS; });

describe('writing on a campaign contact', () => {
  it('is saved on the customer with that email, and shows in both places', async () => {
    const c = await person('known@c.test'), l = await lead('Known@c.test'); as(U.a);
    expect(await say(l, 'Wants a quote', 'whatsapp')).toBe(201);
    const t = await (await tasks.POST(req({ title: 'Send quote', leadId: l, dueAt: new Date(Date.now() - DAY).toISOString() }))).json();
    expect(await prisma.crmNote.count({ where: { leadId: l } })).toBe(0); expect(await prisma.crmTask.count({ where: { leadId: l } })).toBe(0);
    const { timeline } = await contactTimeline(act(), c.id);
    expect(timeline.find((x) => x.body === 'WhatsApp: Wants a quote')).toMatchObject({ kind: 'note', actorId: U.a });
    expect((await listTasks(act(), { view: 'overdue' })).tasks.map((x) => x.id)).toContain(t.id);
    const d = await panel(l); expect(d.crmContactId).toBe(c.id); expect(d.tasks.map((x) => x.title)).toEqual(['Send quote']); expect(d.timeline.map((x) => x.text)).toContain('WhatsApp: Wants a quote');
    const q = (await (await today.GET(req(undefined, 'GET', '/x?scope=all'))).json()).queue as { leadId: string; reasons: string[] }[];
    expect(q.find((x) => x.leadId === l)?.reasons.join()).toMatch(/Task overdue: Send quote/);
    expect(((await (await contacts.GET(req(undefined, 'GET', '/x'))).json()).contacts as { id: string; nextTask: { title: string } | null }[]).find((x) => x.id === l)?.nextTask?.title).toBe('Send quote');
  });
  it('shows what was written in the CRM on the campaign contact too', async () => {
    const c = await person('two@c.test'), l1 = await lead('two@c.test'), c2 = await prisma.outreachCampaign.create({ data: { userId: U.o, orgId: ORG, name: 'B', subject: 's', body: 'b' } }), l2 = await lead('two@c.test', { campaignId: c2.id });
    await prisma.crmContactTask.create({ data: { orgId: ORG, contactId: c.id, title: 'From the CRM' } }); as(U.o);
    for (const l of [l1, l2]) expect((await panel(l)).tasks.map((t) => t.title)).toEqual(['From the CRM']);
    const all = (await (await tasks.GET(req(undefined, 'GET', '/x?scope=all'))).json()).tasks as { title: string }[];
    expect(all.filter((t) => t.title === 'From the CRM')).toHaveLength(1); // one task, though the person is in two campaigns
  });
  it('makes somebody new a contact, for whoever has the campaign contact, without an enquiry', async () => {
    const l = await lead('new@c.test', { to: U.a, business: 'New Ltd' }); as(U.a);
    expect(await say(l, 'Nice chat')).toBe(201);
    const c = await prisma.crmContact.findFirstOrThrow({ where: { orgId: ORG, emailNorm: 'new@c.test' }, include: { leads: true, companies: { include: { company: true } } } });
    expect(c).toMatchObject({ assigneeId: U.a, source: 'campaign' }); expect(c.leads).toHaveLength(0); expect(c.companies[0].company.name).toBe('New Ltd');
  });
  it('never brings an archived customer back, never crosses organizations, and refuses viewers', async () => {
    const c = await person('gone@c.test'); await prisma.crmContact.update({ where: { id: c.id }, data: { deletedAt: new Date() } });
    const l = await lead('gone@c.test'); as(U.o); expect(await say(l, 'Hello')).toBe(201);
    expect((await prisma.crmContact.findUniqueOrThrow({ where: { id: c.id } })).deletedAt).not.toBeNull(); expect((await panel(l)).timeline.map((x) => x.text)).toContain('Hello');
    const x = await lead('known@c.test', { orgId: OTHER, campaignId: CX }); const before = await prisma.crmInteraction.count({ where: { orgId: ORG } });
    as(U.o, OTHER); expect(await say(x, 'Other org')).toBe(201); expect(await prisma.crmInteraction.count({ where: { orgId: ORG } })).toBe(before);
    expect((await panel(x)).timeline.map((t) => t.text).join()).not.toContain('Wants a quote');
    as(U.v); expect(await say(l, 'No')).toBe(403);
  });
  it('reaches a colleague\'s customer without showing what the colleague has', async () => {
    const c = await person('bobs@c.test', U.b); await prisma.crmInteraction.create({ data: { orgId: ORG, contactId: c.id, kind: 'note', summary: 'Private to Bob', body: 'Private to Bob' } });
    await prisma.crmContactTask.create({ data: { orgId: ORG, contactId: c.id, title: 'Bob only' } });
    const l = await lead('bobs@c.test'); as(U.a);
    expect(await say(l, 'Ann spoke to them')).toBe(201); const t = await (await tasks.POST(req({ title: 'Ann calls back', leadId: l }))).json();
    const d = await panel(l); expect(d.crmContactId).toBeNull(); expect(JSON.stringify(d)).not.toMatch(/Private to Bob|Bob only/);
    expect(d.timeline.map((x) => x.text)).toContain('Ann spoke to them'); expect(d.tasks.map((x) => x.title)).toEqual(['Ann calls back']);
    expect((await contactTimeline(act(U.b, 'agent'), c.id)).timeline.some((x) => x.body === 'Ann spoke to them')).toBe(true);
    expect((await taskOne.PATCH(req({ done: true }, 'PATCH'), p(t.id))).status).toBe(200); // still hers to finish, in one place
    expect((await prisma.crmContactTask.findUniqueOrThrow({ where: { id: t.id } })).doneAt).not.toBeNull(); expect((await panel(l)).tasks[0].doneAt).not.toBeNull();
    const bobs = await prisma.crmContactTask.findFirstOrThrow({ where: { title: 'Bob only' } });
    for (const b of [{ done: true }, { title: 'x' }]) expect((await taskOne.PATCH(req(b, 'PATCH'), p(bobs.id))).status).toBe(404);
    expect((await taskOne.DELETE(req({}, 'DELETE'), p(bobs.id))).status).toBe(404);
    as(U.b); expect((await taskOne.DELETE(req({}, 'DELETE'), p(t.id))).status).toBe(403); // he did not make it
    as(U.a); expect((await taskOne.DELETE(req({}, 'DELETE'), p(t.id))).status).toBe(200); expect((await panel(l)).tasks).toEqual([]); // and the original does not come back
  });
});

describe('bringing older notes and tasks over', () => {
  it('copies each once, keeps the originals, and leaves what it cannot or should not move', async () => {
    const c = await person('older@c.test'), l = await lead('older@c.test'), lone = await lead('nobody@c.test'), taken = await lead('taken@c.test', { to: U.b });
    const mine = await person('taken@c.test');
    const at = new Date(Date.now() - 4 * DAY); at.setMilliseconds(0);
    const a1 = await oldNote(l, 'Called twice', 'call', at); await oldNote(l, 'Met at the fair', 'meeting'); await oldNote(l, 'Assigned to Bob.', 'system');
    const t1 = await oldTask(l, 'Old and done', { doneAt: at, doneBy: U.b, assigneeId: 'someone_who_left' }), t2 = await oldTask(l, 'Old and open', { assigneeId: U.b, dueAt: at });
    await oldNote(lone, 'No customer'); await oldNote(taken, 'Bob\'s own'); await oldTask(taken, 'Bob\'s task');
    await expect(bringOverRecords(act(U.a, 'agent'))).rejects.toThrow(/managers/);
    as(U.a); expect((await existing.POST(req({}))).status).toBe(403);
    as(U.o); const r = (await (await existing.POST(req({}))).json()).written;
    expect(r).toMatchObject({ notes: 2, tasks: 2, held: 2, more: false }); expect(r.unmatched).toBe(2); // the archived customer's note from before, and the one with nobody
    expect(await prisma.crmInteraction.findUniqueOrThrow({ where: { id: a1.id } })).toMatchObject({ contactId: c.id, kind: 'call', body: 'Called twice', actorId: U.b, occurredAt: at });
    expect(await prisma.crmContactTask.findUniqueOrThrow({ where: { id: t1.id } })).toMatchObject({ doneAt: at, doneById: U.b, assigneeId: null, source: 'campaign' });
    expect(await prisma.crmContactTask.findUniqueOrThrow({ where: { id: t2.id } })).toMatchObject({ assigneeId: U.b, dueAt: at });
    expect(await prisma.crmNote.count({ where: { leadId: l } })).toBe(3); expect((await prisma.crmContact.findUniqueOrThrow({ where: { id: c.id } })).lastInteractionAt).toEqual(at);
    expect(await prisma.crmNotification.count({ where: { orgId: ORG, href: { contains: c.id } } })).toBe(0); // nobody is told about old work
    const d = await panel(l); expect(d.timeline.filter((x) => x.text === 'Called twice')).toHaveLength(1); expect(d.tasks).toHaveLength(2); expect(d.timeline.map((x) => x.text)).toContain('Assigned to Bob.');
    expect(await bringOverRecords(act())).toMatchObject({ notes: 0, tasks: 0, held: 2 });
    // Ann can open this customer in the CRM but not Bob's campaign contact: his notes only become hers to read if the manager says so.
    expect((await contactTimeline(act(U.a, 'agent'), mine.id)).timeline).toHaveLength(0);
    expect(await bringOverRecords(act(), { includeHeld: true })).toMatchObject({ notes: 1, tasks: 1, held: 0 });
    expect((await contactTimeline(act(U.a, 'agent'), mine.id)).timeline.map((x) => x.body)).toContain('Bob\'s own');
  });
  it('two people pressing the button at once still make one copy', async () => {
    const c = await person('race@c.test'), l = await lead('race@c.test'); for (let i = 0; i < 30; i++) await oldNote(l, `Note ${i}`);
    await Promise.allSettled([bringOverRecords(act()), bringOverRecords(act()), bringOverRecords(act())]); await bringOverRecords(act());
    expect(await prisma.crmInteraction.count({ where: { contactId: c.id } })).toBe(30); expect(await prisma.crmNote.count({ where: { leadId: l, movedAt: null } })).toBe(0);
  });
  it('stops when time runs out and finishes on the next run', async () => {
    const l = await lead('late@c.test'); await person('late@c.test'); await oldNote(l, 'Late');
    expect(await bringOverRecords(act(), { until: Date.now() - 1 })).toMatchObject({ notes: 0, more: true }); expect((await bringOverRecords(act())).notes).toBe(1);
  });
  it('with the CRM switched off, the campaign screen keeps its own notes as before', async () => {
    const l = await lead('off@c.test'); as(U.o); process.env.CRM_CORE = '0';
    try { expect(await say(l, 'Kept here')).toBe(201); expect(await prisma.crmNote.count({ where: { leadId: l } })).toBe(1); expect((await panel(l)).timeline.map((x) => x.text)).toContain('Kept here'); } finally { delete process.env.CRM_CORE; }
  });
});
