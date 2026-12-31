/** Erasing a customer for good, by hand and automatically. Real disposable MySQL; Google is a stand-in. */
import { describe, it, expect, vi, beforeAll } from 'vitest';
import { NextRequest } from 'next/server';
const { st } = vi.hoisted(() => ({ st: { uid: 'er_o', left: 0, removed: [] as string[] } }));
vi.mock('@/lib/requireUser', () => ({ requireVerifiedUser: async () => ({ ok: true, userId: st.uid }), requireUser: async () => ({ ok: true, userId: st.uid }) }));
vi.mock('@/lib/crm/scheduling/gcal', async (o) => ({ ...(await o<any>()), removeEvents: async (_: string, rows: { id: string }[]) => { st.removed.push(...rows.map((r) => r.id)); return st.left; } }));
import { prisma } from '@/lib/prisma';
import * as route from '@/app/api/crm-core/contacts/[id]/erase/route';
import * as auto from '@/app/api/crm-core/auto-erase/route';
import { KEEP_DAYS, eraseContact, setAutoErase, getAutoErase, sweepErasures } from '@/lib/crm/core/erase';
import { sweepAnswers } from '@/lib/mcp/idempotency';
import { recordEnquiry, resolveContact, mergeContacts, type Actor } from '@/lib/crm/core/service';
import { setEmailOptOut } from '@/lib/crm/automation/optout';
import { setChatChoice } from '@/lib/crm/automation/messages';
import { checkRecipient } from '@/lib/acquisition/recipientGuard';
import { isOptedOut } from '@/lib/optOut';

const DAY = 86_400_000; let ORG = '', OTHER = '', C = '';
const act = (role: Actor['role'] = 'owner', orgId = ORG): Actor => ({ orgId, userId: `er_${role[0]}`, role });
const req = (org: string, b?: unknown) => new NextRequest('http://x/x', { ...(b === undefined ? {} : { method: 'POST', body: JSON.stringify(b) }), headers: { 'x-org-id': org, cookie: `rvx_org=${org}` } } as never);
const get = async (id: string, org = ORG) => { const r = await route.GET(req(org), { params: { id } }); return { status: r.status, j: await r.json() }; };
const post = async (id: string, confirm: unknown, org = ORG) => { const r = await route.POST(req(org, { confirm }), { params: { id } }); return { status: r.status, j: await r.json() }; };
/** Every column of every table that holds text, looked through for these words. Nothing is left out by forgetting a table. */
async function traces(words: string[]) {
  const cols = await prisma.$queryRaw<{ t: string; c: string }[]>`SELECT TABLE_NAME t, COLUMN_NAME c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND DATA_TYPE IN ('varchar','text','longtext','mediumtext','json','char')`;
  const by = new Map<string, string[]>(); for (const { t, c } of cols) by.set(t, [...(by.get(t) ?? []), c]);
  const out: string[] = [];
  for (const [t, cs] of Array.from(by)) for (const c of cs) { const [{ n }] = await prisma.$queryRawUnsafe<{ n: bigint }[]>(`SELECT COUNT(*) n FROM \`${t}\` WHERE ${words.map(() => `LOWER(CONVERT(\`${c}\` USING utf8mb4)) LIKE ?`).join(' OR ')}`, ...words.map((w) => `%${w.toLowerCase()}%`)); if (n) out.push(`${t}.${c}`); }
  return out.sort();
}

beforeAll(async () => {
  for (const r of ['o', 'a', 'm', 'g', 'v', 'x']) await prisma.user.create({ data: { id: `er_${r}`, email: `er_${r}@t.test`, name: r, emailVerified: new Date() } });
  ORG = (await prisma.organization.create({ data: { name: 'E', slug: 'er-one', kind: 'business', createdById: 'er_o' } })).id; OTHER = (await prisma.organization.create({ data: { name: 'F', slug: 'er-two', kind: 'business', createdById: 'er_x' } })).id;
  for (const [u, role] of [['o', 'owner'], ['a', 'admin'], ['m', 'manager'], ['g', 'agent'], ['v', 'viewer']]) await prisma.membership.create({ data: { orgId: ORG, userId: `er_${u}`, role } });
  await prisma.membership.create({ data: { orgId: OTHER, userId: 'er_x', role: 'owner' } });
  C = (await prisma.outreachCampaign.create({ data: { userId: 'er_o', orgId: ORG, name: 'A', subject: 's', body: 'b' } })).id;
});

/** One customer with something in every place the product keeps people. */
async function full() {
  const o = { orgId: ORG }, e = await recordEnquiry(ORG, { name: 'Zorblat Quimby', email: 'zorblat@quimby.test', phone: '+2348031112222', message: 'Zorblat asks', quiet: true }), id = e.contactId;
  const old = await resolveContact(ORG, { name: 'Zorblat Old', email: 'zorblat.old@quimby.test' }); await mergeContacts(act(), id, old.contact.id);
  await prisma.crmContactTask.create({ data: { ...o, contactId: id, title: 'Ring Zorblat' } });
  const ag = await prisma.customAgent.create({ data: { userId: 'er_o', ...o, kind: 'assistant', name: 'Desk', status: 'active', publicKey: 'rva_erase', config: {} } });
  const ph = await prisma.whatsAppPhoneNumber.create({ data: { ...o, phoneNumberId: 'pn1', connection: { create: { ...o, wabaId: 'wb1' } as any } } as any });
  const bot = await prisma.telegramBot.create({ data: { ...o, name: 'Bot' } });
  const chat = (channel: string, externalId: string) => prisma.customAgentChat.create({ data: { agentId: ag.id, userId: 'er_o', channel, externalId, visitor: { name: 'Zorblat' }, messages: [{ r: 'v', t: 'I am Zorblat', at: 1 }], archive: { create: { r: 'v', t: 'Zorblat again', at: new Date() } } } });
  for (const [ch, ext] of [['web', 'w1'], ['whatsapp', `wa:${ph.id}:2348031112222`], ['telegram', `tg:${bot.id}:777`]]) { const c = await chat(ch, ext); await prisma.crmConversation.create({ data: { ...o, chatId: c.id, agentId: ag.id, channel: ch, visitorLabel: 'Zorblat', contactId: id, notes: { create: { ...o, authorId: 'er_o', body: 'Zorblat note' } as any } } }); }
  await prisma.whatsAppContact.create({ data: { ...o, phoneRowId: ph.id, waId: '2348031112222', profileName: 'Zorblat', crmContactId: id } });
  await prisma.whatsAppMessage.create({ data: { ...o, phoneRowId: ph.id, waId: '2348031112222', direction: 'in', providerMessageId: 'm1', status: 'read' } });
  await prisma.whatsAppEvent.create({ data: { phoneNumberId: 'pn1', eventKey: 'k1', waId: '2348031112222', kind: 'message', payload: { text: 'Zorblat' } } });
  await prisma.telegramContact.create({ data: { ...o, botId: bot.id, telegramUserId: '777', firstName: 'Zorblat', crmContactId: id } });
  await prisma.telegramUpdate.create({ data: { botId: bot.id, updateId: '1', chatId: '777', payload: { text: 'Zorblat' } } });
  const ap = await prisma.crmAppointment.create({ data: { ...o, contactId: id, status: 'confirmed', startsAt: new Date(Date.now() + DAY), notes: 'Zorblat visits', gcalCalendarId: 'primary' } });
  const au = await prisma.crmAutomation.create({ data: { ...o, kind: 'followup', name: 'F', trigger: 'manual', stopOn: [] } });
  await prisma.crmAutomationRun.create({ data: { ...o, automationId: au.id, contactId: id, refKey: 'x', sends: { create: { ...o, contactId: id, stepPosition: 0, status: 'sent', toEmail: 'zorblat@quimby.test', subject: 'Hi Zorblat', body: 'x' } as any } } });
  await prisma.crmNotification.create({ data: { ...o, userId: 'er_o', kind: 'assigned', title: 'Zorblat was assigned', href: `/crm/contacts/${id}`, dedupeKey: 'z' } });
  const lead = await prisma.outreachLead.create({ data: { campaignId: C, userId: 'er_o', ...o, email: 'zorblat@quimby.test', name: 'Zorblat', token: 'er_z', status: 'sent' } });
  await prisma.crmNote.create({ data: { ownerId: 'er_o', ...o, leadId: lead.id, authorId: 'er_o', body: 'Zorblat old note' } }); await prisma.crmTask.create({ data: { ownerId: 'er_o', ...o, leadId: lead.id, title: 'Zorblat old task', createdBy: 'er_o' } });
  await prisma.campaignReply.create({ data: { userId: 'er_o', campaignId: C, leadId: lead.id, fromEmail: 'zorblat@quimby.test', text: 'Zorblat replied', receivedAt: new Date(), replyClass: 'x' } });
  await prisma.leadWhatsApp.create({ data: { userId: 'er_o', campaignId: C, leadId: lead.id, phone: '2348031112222' } }); await prisma.campaignLog.create({ data: { userId: 'er_o', campaignId: C, leadId: lead.id, agent: 'reply', action: 'Replied', detail: 'Zorblat' } });
  const list = await prisma.leadList.create({ data: { ...o, createdById: 'er_o', name: 'L', nameKey: 'l' } }), item = (x: object) => prisma.leadListItem.create({ data: { ...o, listId: list.id, addedById: 'er_o', source: 'manual', ...x } as any });
  await item({ kind: 'person', dedupeKey: '1', name: 'Zorblat', email: 'zorblat@quimby.test' }); await item({ kind: 'person', dedupeKey: '2', name: 'Zorblat P', phone: '+2348031112222' }); await item({ kind: 'business', dedupeKey: '3', name: 'Acme', email: 'zorblat@quimby.test' });
  await prisma.orgAuditLog.create({ data: { ...o, actorType: 'user', action: 'crm.contact.updated', targetType: 'crm_contact', targetId: id, targetName: 'Zorblat Quimby' } });
  // What an AI assistant was told, kept so a repeated request is not carried out twice.
  const cn = await prisma.mcpConnection.create({ data: { userId: 'er_o', clientId: 'c', clientName: 'App', clientHost: 'x.test', scopes: [], status: 'active', orgs: { create: { orgId: ORG } } } });
  await prisma.mcpIdempotency.create({ data: { key: 'er_k', connectionId: cn.id, argsHash: 'h', result: { name: 'Zorblat Quimby', email: 'zorblat@quimby.test' }, expiresAt: new Date(Date.now() + DAY) } });
  return { id, ap: ap.id };
}

describe('erasing by hand', () => {
  it('is only for the owner of that organization, who must type the name', async () => {
    const { contactId: id } = await recordEnquiry(ORG, { name: 'Guarded Person', email: 'guard@e.test', quiet: true });
    for (const u of ['er_a', 'er_m', 'er_g', 'er_v']) { st.uid = u; expect((await get(id)).status).toBe(403); expect((await post(id, 'Guarded Person')).status).toBe(403); }
    st.uid = 'er_x'; expect((await get(id, OTHER)).status).toBe(404); expect((await post(id, 'Guarded Person', OTHER)).status).toBe(404); expect((await post(id, 'Guarded Person')).status).toBeGreaterThanOrEqual(400);
    await expect(eraseContact(act('admin'), id, 'Guarded Person')).rejects.toMatchObject({ status: 403 });
    st.uid = 'er_o'; for (const x of [undefined, '', 'Guarded', { a: 1 }, ['Guarded Person']]) expect((await post(id, x)).status).toBe(400);
    expect(await prisma.crmContact.count({ where: { id } })).toBe(1); expect((await post(id, '  guarded   PERSON ')).status).toBe(200); expect((await post(id, 'Guarded Person')).status).toBe(404);
  });
  it('shows what will go, then leaves no trace of the person in any table', async () => {
    const { id, ap } = await full(); st.uid = 'er_o'; st.left = 1; st.removed = [];
    const words = ['zorblat', '8031112222']; expect((await traces(words)).length).toBeGreaterThan(20); // the search does find them first
    const p = await get(id);
    expect(p.j).toMatchObject({ label: 'Zorblat Quimby', upcoming: 1, googleEvents: 1, counts: { conversations: 3, appointments: 1, tasks: 1, automations: 1, campaignContacts: 1, listEntries: 3 } });
    const r = await post(id, 'Zorblat Quimby'); expect(r.status).toBe(200); expect(r.j.googleLeft).toBe(1); expect(r.j.counts).toEqual(p.j.counts); expect(st.removed).toEqual([ap]); st.left = 0;
    expect(await traces(words)).toEqual([]);
    expect(await prisma.mcpIdempotency.findUnique({ where: { key: 'er_k' } })).toMatchObject({ result: null }); // still there, so the request cannot run twice
    expect(await sweepAnswers(new Date(Date.now() + 2 * DAY))).toBeGreaterThan(0); expect(await prisma.mcpIdempotency.count({ where: { key: 'er_k' } })).toBe(0);
    expect(await prisma.leadListItem.findMany({ where: { orgId: ORG }, select: { name: true, email: true } })).toEqual([{ name: 'Acme', email: null }]); // the business stays
    expect(await prisma.telegramContact.findFirst({ where: { telegramUserId: '777' } })).toMatchObject({ firstName: null, crmContactId: null, optedOutAt: expect.any(Date) });
    const log = await prisma.orgAuditLog.findFirstOrThrow({ where: { orgId: ORG, action: 'crm.contact.erased', targetId: id } }); expect(log).toMatchObject({ actorId: 'er_o', targetName: null }); expect(log.meta).toMatchObject({ googleLeft: 1, automatic: false });
  }, 60_000);
  it('leaves other people alone, including a detail that is now theirs', async () => {
    const a = await recordEnquiry(ORG, { name: 'First', email: 'shared@e.test', quiet: true }), b = await recordEnquiry(ORG, { name: 'Second', email: 'second@e.test', quiet: true });
    await prisma.crmContact.update({ where: { id: a.contactId }, data: { emailNorm: null } }); await prisma.crmContactIdentity.create({ data: { orgId: ORG, contactId: b.contactId, kind: 'email', value: 'shared@e.test', norm: 'shared@e.test' } });
    await prisma.outreachLead.create({ data: { campaignId: C, userId: 'er_o', orgId: ORG, email: 'shared@e.test', token: 'er_s' } });
    const x = await recordEnquiry(OTHER, { name: 'First', email: 'shared@e.test', quiet: true });
    await eraseContact(act(), a.contactId, 'First');
    expect(await prisma.crmContact.count({ where: { id: { in: [b.contactId, x.contactId] } } })).toBe(2); expect(await prisma.crmLead.count({ where: { id: { in: [b.leadId, x.leadId] } } })).toBe(2);
    expect(await prisma.outreachLead.count({ where: { token: 'er_s' } })).toBe(1); expect(await isOptedOut({ orgId: ORG }, 'shared@e.test')).toBe(false);
  });
  it('two attempts at once erase once', async () => {
    const { contactId: id } = await recordEnquiry(ORG, { name: 'Twice', email: 'twice@e.test', quiet: true });
    const r = await Promise.allSettled([eraseContact(act(), id, 'Twice'), eraseContact(act(), id, 'Twice')]);
    expect(r.filter((x) => x.status === 'fulfilled')).toHaveLength(1); expect(await prisma.orgAuditLog.count({ where: { action: 'crm.contact.erased', targetId: id } })).toBe(1);
  });
});

describe('after someone was erased', () => {
  it('nobody in that organization messages them by mistake, and only that organization is affected', async () => {
    const { contactId } = await recordEnquiry(ORG, { name: 'Leave Me', email: 'leave@e.test', phone: '+2348035556666', quiet: true }); await eraseContact(act(), contactId, 'Leave Me');
    expect(await isOptedOut({ orgId: ORG }, 'LEAVE@e.test')).toBe(true); expect(await isOptedOut({ orgId: OTHER }, 'leave@e.test')).toBe(false);
    expect((await checkRecipient('er_o', { orgId: ORG, email: 'leave@e.test' })).allowed).toBe(false); expect((await checkRecipient('er_o', { orgId: ORG, phone: '+234 803 555 6666' })).allowed).toBe(false);
    expect((await checkRecipient('er_x', { orgId: OTHER, phone: '+2348035556666' })).allowed).toBe(true); expect((await checkRecipient('er_o', { orgId: ORG, phone: '+2348035550000' })).allowed).toBe(true);
    const rows = JSON.stringify(await prisma.crmDoNotContact.findMany({ where: { orgId: ORG } })); expect(rows).not.toMatch(/leave|5556666/);
    const key = process.env.NEXTAUTH_SECRET, dnc = process.env.CRM_DNC_KEY; delete process.env.NEXTAUTH_SECRET; delete process.env.CRM_DNC_KEY; // the list cannot be read: refuse, do not guess
    try { expect((await checkRecipient('er_o', { orgId: ORG, email: 'anyone@e.test' })).allowed).toBe(false); } finally { if (key) process.env.NEXTAUTH_SECRET = key; if (dnc) process.env.CRM_DNC_KEY = dnc; }
  });
  it('if they come back they are a new customer with automatic messages off, until the team switches them on', async () => {
    const e = await recordEnquiry(ORG, { name: 'Back Again', email: 'leave@e.test', phone: '+2348035556666', quiet: true });
    const c = await prisma.crmContact.findUniqueOrThrow({ where: { id: e.contactId } }); expect(c.emailOptOutAt && c.whatsappOptOutAt && c.telegramOptOutAt).toBeTruthy(); expect(e.leadId).toBeTruthy();
    expect(await prisma.crmInteraction.count({ where: { contactId: c.id, kind: 'optout' } })).toBe(1);
    await setEmailOptOut(ORG, c.id, false, 'er_o', 'staff'); expect(await isOptedOut({ orgId: ORG }, 'leave@e.test')).toBe(false); expect((await checkRecipient('er_o', { orgId: ORG, phone: '+2348035556666' })).allowed).toBe(false); // one choice at a time
    await setChatChoice(ORG, c.id, 'whatsapp', false, 'er_o'); expect((await checkRecipient('er_o', { orgId: ORG, phone: '+2348035556666' })).allowed).toBe(true);
  });
});

describe('erasing archived customers automatically', () => {
  const later = (d: number) => new Date(Date.now() + d * DAY), run = (d: number) => sweepErasures(Date.now() + 20_000, later(d));
  const gone = async (id: string) => !(await prisma.crmContact.count({ where: { id } }));
  const archived = async (n: string, ago: number, org = ORG) => { const { contactId } = await recordEnquiry(org, { name: n, email: `${n}@e.test`, quiet: true }); await prisma.crmContact.update({ where: { id: contactId }, data: { deletedAt: later(-ago) } }); return contactId; };
  it('does nothing until the owner switches it on', async () => {
    const id = await archived('longgone', 400); expect(await run(0)).toBe(0); expect((await getAutoErase(act())).on).toBe(false);
    for (const u of ['er_a', 'er_m', 'er_g', 'er_v']) { st.uid = u; expect((await auto.POST(req(ORG, { on: true }))).status).toBe(403); } await expect(setAutoErase(act('admin'), true)).rejects.toMatchObject({ status: 403 });
    st.uid = 'er_g'; expect((await auto.GET(req(ORG))).status).toBe(403); st.uid = 'er_m'; expect(await (await auto.GET(req(ORG))).json()).toMatchObject({ on: false, canChange: false, days: KEEP_DAYS });
    st.uid = 'er_o'; expect((await auto.POST(req(ORG, { on: 'yes' }))).status).toBe(400); expect(await run(400)).toBe(0); expect(await gone(id)).toBe(false);
  });
  it('gives everyone 30 days from being archived or from switching it on, whichever is later', async () => {
    const old = (await prisma.crmContact.findFirstOrThrow({ where: { name: 'longgone' } })).id, kept = await recordEnquiry(ORG, { name: 'Active', email: 'active@e.test', quiet: true }), other = await archived('elsewhere', 400, OTHER);
    await prisma.crmProfile.upsert({ where: { orgId: ORG }, create: { orgId: ORG, capabilities: { keepme: 1 } }, update: { capabilities: { keepme: 1 } } });
    st.uid = 'er_o'; expect(await (await auto.POST(req(ORG, { on: true }))).json()).toMatchObject({ on: true }); const since = (await getAutoErase(act())).since;
    await setAutoErase(act(), true); expect((await getAutoErase(act())).since).toEqual(since); expect((await prisma.crmProfile.findUniqueOrThrow({ where: { orgId: ORG } })).capabilities).toMatchObject({ keepme: 1 });
    const recent = await archived('recent', -10), restored = await archived('restored', 5); // archived ten days from now; and one brought back in time
    expect(await run(KEEP_DAYS - 1)).toBe(0); await prisma.crmContact.update({ where: { id: restored }, data: { deletedAt: null } });
    expect(await run(KEEP_DAYS + 1)).toBe(1); expect(await gone(old)).toBe(true); expect(await gone(recent)).toBe(false); expect(await gone(restored)).toBe(false);
    expect(await run(KEEP_DAYS + 11)).toBe(1); expect(await gone(recent)).toBe(true); expect(await gone(kept.contactId)).toBe(false); expect(await gone(other)).toBe(false);
    expect(await prisma.orgAuditLog.findFirst({ where: { action: 'crm.contact.erased', targetId: old } })).toMatchObject({ actorType: 'system', actorId: null });
    expect(await prisma.orgAuditLog.count({ where: { orgId: ORG, action: 'crm.auto_erase.changed' } })).toBe(1);
  });
  it('stops as soon as it is switched off, and the clock starts again next time', async () => {
    const id = await archived('spared', 0); await setAutoErase(act(), false); expect(await run(400)).toBe(0); expect((await prisma.crmProfile.findUniqueOrThrow({ where: { orgId: ORG } })).capabilities).toEqual({ keepme: 1 });
    await setAutoErase(act(), true); expect(await run(0)).toBe(0); expect(await gone(id)).toBe(false);
  });
});
