/**
 * CRM promises that a small change could quietly break, on a REAL disposable MySQL: follow-ups start, stop and take turns correctly; every customer message
 * is kept and reaches a person; enquiries, tags and phone numbers survive; and nobody's work is stranded when they leave. Nothing here can send real mail.
 */
import { it, expect, vi, beforeAll, beforeEach, afterAll, describe } from 'vitest';

type Mail = { to: string; subject: string; html?: string; replyTo?: string; platform?: boolean };
const st = vi.hoisted(() => ({ mails: [] as Array<{ to: string; subject: string; html?: string; replyTo?: string; platform?: boolean }>, ai: 0, mailbox: true, inbox: [] as Array<{ uid: number; from: string; subject: string; text: string; id: string; at?: Date; headers?: string }> }));
vi.mock('@/lib/org/integrations', async (o) => ({
  ...(await o<object>()),
  loadOrgMailbox: async () => (st.mailbox ? { fromAddress: 'desk@clinic.test', fromName: 'Clinic', transport: { sendMail: async (m: Mail) => { st.mails.push(m); } } } : null),
  orgMailboxLogin: async () => ({ host: 'smtp.clinic.test', user: 'desk@clinic.test', pass: 'x' }),
}));
vi.mock('@/lib/email', async (o) => ({ ...(await o<object>()), createTransporter: () => ({ sendMail: async (m: Mail) => { st.mails.push({ ...m, platform: true }); return {}; } }) }));
vi.mock('@/lib/usage', async (o) => ({ ...(await o<object>()), checkAndIncrementAIForUser: async () => { st.ai++; return { ok: false }; } }));
vi.mock('imapflow', () => ({
  ImapFlow: class {
    async connect() {} async logout() {}
    async getMailboxLock() { return { release() {} }; }
    fetch() { const items = st.inbox; return (async function* () { for (const m of items) yield { uid: m.uid, envelope: { from: [{ address: m.from }], subject: m.subject, messageId: m.id } }; })(); }
    async fetchOne(u: string) { const m = st.inbox.find((x) => String(x.uid) === u)!; return { source: Buffer.from(`From: ${m.from}\r\nTo: desk@clinic.test\r\nSubject: ${m.subject}\r\nMessage-ID: ${m.id}\r\nDate: ${(m.at ?? new Date(Date.now() + 1000)).toUTCString()}\r\n${m.headers ?? ''}Content-Type: text/plain\r\n\r\n${m.text}`) }; }
  },
}));

import { prisma } from '@/lib/prisma';
import { recordEnquiry, resolveContact, updateLead, listLeads, addNote, type Actor } from '@/lib/crm/core/service';
import { updateContact, createContact, importContacts } from '@/lib/crm/core/queries';
import { saveAutomation, setAutomationStatus, listApprovals } from '@/lib/crm/automation/service';
import { tick } from '@/lib/crm/automation/engine';
import { crmReply } from '@/lib/crm/automation/inbox';
import { handleChatMessage } from '@/lib/agents/chat';
import { releaseToAi, listConversations, importExistingChats, takeOver, getConversation } from '@/lib/crm/core/conversations';
import { saveSetup } from '@/lib/crm/core/setup';
import { createOpportunity } from '@/lib/crm/core/pipeline';
import { createTask } from '@/lib/crm/core/tasks';
import { notifyBooked } from '@/lib/crm/scheduling/notify';
import { assertMayChange, getAppointment } from '@/lib/crm/scheduling/service';
import { removeMember } from '@/lib/org/members';
import { checkOrgInbox } from '@/lib/acqInboxReader';

let A = '', B = '', WEB: Awaited<ReturnType<typeof prisma.customAgent.create>>, INTERNAL: typeof WEB;
const ago = (days: number) => new Date(Date.now() - days * 864e5);
const act = (orgId: string, userId: string, role: Actor['role']): Actor => ({ orgId, userId, role });
const owner = () => act(A, 'rl_o', 'owner');
const settle = () => new Promise((r) => setTimeout(r, 400)); // triggers run after the request, without being waited for
const step = { delayMinutes: 0, subject: 'Hi', body: 'Hello there, thanks for contacting us today.' };
async function automation(org: string, trigger: string, x: Record<string, unknown> = {}) {
  const o = act(org, 'rl_o', 'owner');
  const a = await saveAutomation(o, null, { kind: 'followup', name: `n${Math.random()}`, trigger, windowStart: 0, windowEnd: 24, weekdaysOnly: false, steps: [step], ...x });
  await setAutomationStatus(o, a.id, 'activate');
  return { id: a.id, first: (await prisma.crmAutomationStep.findFirstOrThrow({ where: { automationId: a.id }, orderBy: { position: 'asc' } })).position };
}
const off = (id: string) => setAutomationStatus(owner(), id, 'archive');
/** Someone part way through a follow-up who has had the first message. */
async function followed(email: string, x: Record<string, unknown> = {}) {
  const a = await automation(A, 'manual', { steps: [step, { ...step, delayMinutes: 1440 }], ...x });
  const c = (await resolveContact(A, { name: email, email })).contact.id;
  const lead = (await recordEnquiry(A, { email, quiet: true })).leadId;
  const run = await prisma.crmAutomationRun.create({ data: { orgId: A, automationId: a.id, contactId: c, leadId: lead, refKey: email, currentStep: a.first + 1, nextAt: new Date(Date.now() + 864e5), enrolledAt: ago(2) } });
  const send = await prisma.crmAutomationSend.create({ data: { orgId: A, runId: run.id, contactId: c, stepPosition: a.first, status: 'sent', sentAt: ago(1), toEmail: email, subject: 'Hi', body: 'B' } });
  return { a, c, lead, run: run.id, send: send.id };
}
const runOf = (id: string) => prisma.crmAutomationRun.findUniqueOrThrow({ where: { id } });

beforeAll(async () => {
  for (const id of ['rl_o', 'rl_m', 'rl_g', 'rl_h', 'rl_v']) await prisma.user.create({ data: { id, email: `${id}@t.test`, name: id, emailVerified: new Date() } });
  const org = async (slug: string) => (await prisma.organization.create({ data: { name: 'Clinic', slug, kind: 'business', createdById: 'rl_o' } })).id;
  A = await org('rl-a'); B = await org('rl-b');
  for (const o of [A, B]) await prisma.orgIntegration.create({ data: { orgId: o, provider: 'mailbox', status: 'connected', connectedById: 'rl_o' } });
  for (const o of [A, B]) for (const [u, role] of [['rl_o', 'owner'], ['rl_m', 'manager'], ['rl_g', 'agent'], ['rl_h', 'agent'], ['rl_v', 'viewer']]) await prisma.membership.create({ data: { orgId: o, userId: u, role } });
  const agent = (publicKey: string, template?: string) => prisma.customAgent.create({ data: { userId: 'rl_o', orgId: A, kind: 'assistant', name: 'Desk', status: 'active', publicKey, config: { ...(template ? { template } : {}), business: { name: 'C', about: 'A dental clinic.' }, skills: ['knowledge', 'leadCapture', 'handoff'], channels: { web: true } } } });
  WEB = await agent('rva_rlreliabilitykey00001'); INTERNAL = await agent('rva_rlreliabilitykey00002', 'internal');
  process.env.SMTP_HOST = 'smtp.invalid.test';
}, 60_000);
beforeEach(() => { st.mails.length = 0; st.inbox = []; st.mailbox = true; });
afterAll(async () => { delete process.env.SMTP_HOST; await prisma.crmAutomation.deleteMany({ where: { orgId: { in: [A, B] } } }); await prisma.$disconnect(); });

describe('follow-ups start for the right people', () => {
  it('a lead the team spoke to is not treated as gone quiet; a silent one is', async () => {
    const make = async (email: string) => { const r = await recordEnquiry(A, { name: email, email, source: 'website_form', quiet: true }); await prisma.crmLead.update({ where: { id: r.leadId }, data: { createdAt: ago(10), lastInteractionAt: ago(10) } }); await prisma.crmContact.update({ where: { id: r.contactId }, data: { lastInteractionAt: ago(10) } }); return r; };
    const busy = await make('busy@x.test'), quiet = await make('quiet@x.test');
    await addNote(owner(), busy.contactId, 'Spoke on the phone just now', 'call');
    const a = await automation(A, 'lead_inactive', { inactiveDays: 3 }); await tick();
    const runs = (await prisma.crmAutomationRun.findMany({ where: { automationId: a.id } })).map((r) => r.contactId);
    expect(runs).toContain(quiet.contactId); expect(runs).not.toContain(busy.contactId);
    await off(a.id);
  });
  it('importing old contacts or old chats starts nothing unless asked to', async () => {
    const a = await automation(A, 'lead_created'); const count = () => prisma.crmAutomationRun.count({ where: { automationId: a.id } });
    await importContacts(owner(), 'name,email\nOld One,old1@x.test\nOld Two,old2@x.test\n', true, { asLeads: true });
    await prisma.customAgentChat.create({ data: { agentId: WEB.id, userId: 'rl_o', channel: 'web', externalId: 'rlhist1', visitor: { email: 'hist@x.test' }, messages: [{ r: 'v', t: 'hi', at: 1 }], status: 'lead', createdAt: ago(200) } });
    await importExistingChats(owner()); await settle();
    expect(await count()).toBe(0);
    expect(await prisma.crmLead.count({ where: { orgId: A, contact: { emailNorm: { in: ['old1@x.test', 'old2@x.test', 'hist@x.test'] } } } })).toBe(3);
    await importContacts(owner(), 'name,email\nNew One,new1@x.test\n', true, { asLeads: true, startFollowUps: true }); await settle();
    expect(await count()).toBe(1);
    await off(a.id);
  });
});

describe('the periodic pass', () => {
  it('paused automations and busy organizations do not hold up anybody else', async () => {
    const paused = await automation(A, 'manual'), busy = await automation(A, 'manual'), mine = await automation(B, 'manual');
    const rows = (automationId: string, p: string) => Array.from({ length: 120 }, (_, i) => ({ orgId: A, automationId, contactId: `ghost${p}${i}`, refKey: `${p}${i}`, currentStep: 0, nextAt: ago(1) }));
    await prisma.crmAutomationRun.createMany({ data: [...rows(paused.id, 'p'), ...rows(busy.id, 'b')] }); await setAutomationStatus(owner(), paused.id, 'pause');
    const c = (await resolveContact(B, { name: 'Bea', email: 'bea@x.test' })).contact.id;
    const run = await prisma.crmAutomationRun.create({ data: { orgId: B, automationId: mine.id, contactId: c, refKey: 'x', currentStep: mine.first, nextAt: new Date(Date.now() - 1000) } });
    await tick();
    expect(await prisma.crmAutomationSend.count({ where: { runId: run.id } })).toBe(1);
    await prisma.crmAutomationRun.deleteMany({ where: { automationId: { in: [paused.id, busy.id] } } });
  });
  it('a send that was cut off is never repeated on its own: a person decides', async () => {
    const f = await followed('crash@x.test', { requireApproval: false });
    await prisma.crmAutomationSend.update({ where: { id: f.send }, data: { status: 'sending', sentAt: null } });
    await prisma.$executeRaw`UPDATE CrmAutomationSend SET updatedAt = DATE_SUB(NOW(3), INTERVAL 1 DAY) WHERE id = ${f.send}`;
    await tick();
    expect(st.mails.filter((m) => m.to === 'crash@x.test')).toHaveLength(0);
    expect((await listApprovals(owner())).find((x) => x.id === f.send)?.warning).toMatch(/may already have been sent/);
  });
});

describe('answers to automated email', () => {
  it('a reply goes on the timeline once and ends the follow-ups', async () => {
    const f = await followed('ann@x.test');
    st.inbox = [{ uid: 1, from: 'ann@x.test', subject: 'Re: Hi', text: 'Thanks, please call me on Tuesday.\r\n\r\nOn Mon, Dec 14 2026 Clinic wrote:\r\n> Unsubscribe', id: '<a1@x.test>' }];
    expect(await checkOrgInbox(A)).toMatchObject({ ok: true, replies: 1 });
    expect(await runOf(f.run)).toMatchObject({ status: 'stopped', stopReason: 'replied' });
    expect(await checkOrgInbox(A)).toMatchObject({ ok: true, replies: 0 });
    const log = await prisma.crmInteraction.findMany({ where: { contactId: f.c, kind: 'reply' } });
    expect(log).toHaveLength(1); expect(log[0].body).toBe('Thanks, please call me on Tuesday.');
    expect((await prisma.crmContact.findUniqueOrThrow({ where: { id: f.c } })).emailOptOutAt).toBeNull(); // the quoted footer is not a request
  });
  it('an out-of-office answer changes nothing; "stop emailing me" opts out; older mail is ignored', async () => {
    const [ooo, stop, old] = [await followed('ooo@x.test'), await followed('stop@x.test'), await followed('oldmail@x.test')];
    st.inbox = [
      { uid: 1, from: 'ooo@x.test', subject: 'Automatic reply: Hi', text: 'I am away until Monday.', id: '<o1@x.test>', headers: 'Auto-Submitted: auto-replied\r\n' },
      { uid: 2, from: 'stop@x.test', subject: 'Re: Hi', text: 'Please stop emailing me.', id: '<s1@x.test>' },
      { uid: 3, from: 'oldmail@x.test', subject: 'Question', text: 'Are you open?', id: '<p1@x.test>', at: ago(5) },
    ];
    await checkOrgInbox(A);
    expect((await runOf(ooo.run)).status).toBe('active'); expect((await runOf(old.run)).status).toBe('active');
    expect((await runOf(stop.run)).stopReason).toBe('opted_out');
    expect((await prisma.crmContact.findUniqueOrThrow({ where: { id: stop.c } })).emailOptOutAt).not.toBeNull();
  });
  it('a bounced address is marked, stopped, and not enrolled again', async () => {
    const f = await followed('gone@x.test');
    st.inbox = [{ uid: 1, from: 'mailer-daemon@mx.test', subject: 'Undelivered Mail Returned to Sender', text: 'gone@x.test: 550 5.1.1 user unknown', id: '<b1@mx.test>' }];
    expect(await checkOrgInbox(A)).toMatchObject({ ok: true, bounces: 1 });
    expect(await runOf(f.run)).toMatchObject({ status: 'stopped', stopReason: 'bounced' });
    expect(await prisma.crmAutomationSend.findUniqueOrThrow({ where: { id: f.send } })).toMatchObject({ status: 'failed', error: expect.stringMatching(/^Bounced/) });
    const again = await automation(A, 'lead_created'); await recordEnquiry(A, { email: 'gone@x.test', source: 'website_form', sourceRef: 'gone2' }); await settle();
    expect(await prisma.crmAutomationRun.count({ where: { automationId: again.id } })).toBe(0); await off(again.id);
  });
  it('one organization never files mail on another one\'s contact', async () => {
    const f = await followed('cross@x.test');
    st.inbox = [{ uid: 1, from: 'cross@x.test', subject: 'Re: Hi', text: 'Yes please', id: '<c1@x.test>' }];
    expect(await checkOrgInbox(B)).toMatchObject({ ok: true, replies: 0 });
    expect(await crmReply(B, { contactId: f.c, firstSentAt: ago(1) }, { messageId: 'z', subject: '', text: 'x', at: new Date() })).toBe('ignored');
    expect((await runOf(f.run)).status).toBe('active');
  });
});

describe('chats', () => {
  const say = (who: string, t: string, a = WEB) => handleChatMessage(a, 'web', who, t);
  const conv = async (who: string) => prisma.crmConversation.findUniqueOrThrow({ where: { chatId: (await prisma.customAgentChat.findFirstOrThrow({ where: { externalId: who } })).id } });
  const transcript = async (who: string) => (await prisma.customAgentChat.findFirstOrThrow({ where: { externalId: who } })).messages as unknown as { r: string; t: string; at: number }[];

  it('the AI limit is per day, so a returning customer is answered again', async () => {
    for (let i = 0; i < 13; i++) await say('rl_capvisitor', `question number ${i}`);
    const used = st.ai; await say('rl_capvisitor', 'one more'); expect(st.ai).toBe(used);
    const id = (await prisma.customAgentChat.findFirstOrThrow({ where: { externalId: 'rl_capvisitor' } })).id;
    await prisma.customAgentChat.update({ where: { id }, data: { messages: (await transcript('rl_capvisitor')).map((m) => ({ ...m, at: m.at - 2 * 864e5 })) } });
    await say('rl_capvisitor', 'hello again'); expect(st.ai).toBeGreaterThan(used);
  }, 60_000);
  it('keeps every message sent to a member of staff, and those past the daily limit', async () => {
    await say('rl_staffchat1', 'hello'); await takeOver(owner(), (await conv('rl_staffchat1')).id);
    for (let i = 0; i < 45; i++) await say('rl_staffchat1', `to staff ${i}`);
    expect((await transcript('rl_staffchat1')).filter((m) => m.t.startsWith('to staff'))).toHaveLength(45);
    await releaseToAi(owner(), (await conv('rl_staffchat1')).id);
    expect(await say('rl_staffchat1', 'I want to speak to a human')).toMatchObject({ limited: true });
    expect((await transcript('rl_staffchat1')).some((m) => m.t === 'I want to speak to a human')).toBe(true);
    expect((await conv('rl_staffchat1')).handoffAt).not.toBeNull();
  }, 60_000);
  it('every new request for a person is flagged and emailed, once each', async () => {
    const alerts = () => st.mails.filter((m) => m.platform).length;
    await say('rl_handover1', 'I want to speak to a human'); expect(alerts()).toBe(1); // no contact details given yet
    await say('rl_handover1', 'please, a human'); expect(alerts()).toBe(1);
    const id = (await conv('rl_handover1')).id; await takeOver(owner(), id); await releaseToAi(owner(), id);
    await say('rl_handover1', 'I want to speak to a real person, this is urgent');
    expect(alerts()).toBe(2);
    expect((await listConversations(owner(), { status: 'needs_person' })).conversations.map((c) => c.id)).toContain(id);
  });
  it('an internal agent never turns what the team types into customers', async () => {
    await say('rl_teammate1', 'Our supplier is supplier@x.test, where is the policy?', INTERNAL); await settle();
    expect(await prisma.crmContact.count({ where: { orgId: A, emailNorm: 'supplier@x.test' } })).toBe(0);
  });
});

describe('enquiries and contacts keep what was learned', () => {
  const chat = (n: string, x: object = {}) => recordEnquiry(A, { name: 'Wale', phone: `+23480311100${n}`, source: 'whatsapp', sourceRef: `rlchat${n}`, continuing: true, ...x });
  it('a need mentioned later fills the open enquiry, without a timeline entry per message', async () => {
    const r = await chat('01'); for (let i = 0; i < 5; i++) await chat('01', { service: 'Dental implants', summary: 'Wants implants', company: 'Acme' });
    expect(await prisma.crmLead.findUniqueOrThrow({ where: { id: r.leadId } })).toMatchObject({ service: 'Dental implants', summary: 'Wants implants' });
    expect(await prisma.crmContactCompany.count({ where: { contactId: r.contactId } })).toBe(1);
    expect(await prisma.crmInteraction.count({ where: { contactId: r.contactId, kind: 'chat' } })).toBeLessThanOrEqual(1);
  });
  it('coming back after a closed enquiry opens a new one', async () => {
    const r = await chat('02'); await updateLead(owner(), r.leadId, { status: 'lost' });
    expect((await chat('02')).leadId).toBe(r.leadId); // still the same conversation
    await prisma.$executeRaw`UPDATE CrmLead SET updatedAt = DATE_SUB(NOW(3), INTERVAL 3 DAY), lastInteractionAt = DATE_SUB(NOW(3), INTERVAL 3 DAY), convertedAt = NULL WHERE id = ${r.leadId}`;
    await prisma.crmInteraction.updateMany({ where: { contactId: r.contactId }, data: { occurredAt: ago(3) } });
    const back = await chat('02', { service: 'Whitening' }); expect(back.leadId).not.toBe(r.leadId);
    expect((await chat('02')).leadId).toBe(back.leadId);
  });
  it('the organization\'s country code applies to edits and imports too', async () => {
    await saveSetup(owner(), { defaultCountryCode: '44' });
    const live = (await resolveContact(A, { name: 'Uk', phone: '07911123456' })).contact.id, other = (await resolveContact(A, { name: 'E', email: 'uk2@x.test' })).contact.id;
    expect((await prisma.crmContact.findUniqueOrThrow({ where: { id: live } })).phoneNorm).toMatch(/447911123456$/);
    await updateContact(owner(), other, { phone: '07911123457' });
    expect((await prisma.crmContact.findUniqueOrThrow({ where: { id: other } })).phoneNorm).toMatch(/447911123457$/);
    expect((await importContacts(owner(), 'name,phone\nUk,07911123456\n', false)).created).toBe(0);
    await saveSetup(owner(), { defaultCountryCode: '234' });
  });
  it('adding someone again adds tags and never takes a colleague\'s customer', async () => {
    const c = await createContact(owner(), { name: 'Tag', email: 'tag@x.test', tags: 'VIP, Gold' });
    await importContacts(owner(), 'name,email,tags\nTag,tag@x.test,newsletter\n', true, {});
    const tags = async () => (await prisma.crmContact.findUniqueOrThrow({ where: { id: c.id } })).tags as string[];
    expect(await tags()).toEqual(expect.arrayContaining(['vip', 'gold', 'newsletter']));
    await updateContact(owner(), c.id, { assigneeId: 'rl_h' });
    await expect(createContact(act(A, 'rl_g', 'agent'), { email: 'tag@x.test', tags: 'mine' })).rejects.toThrow(/colleague/i);
    expect(await tags()).not.toContain('mine');
  });
});

describe('who sees and owns the work', () => {
  it('an agent given an enquiry can open it even when a colleague looks after the contact', async () => {
    const mgr = act(A, 'rl_m', 'manager'), g = act(A, 'rl_g', 'agent'); const r = await recordEnquiry(A, { name: 'Vis', email: 'vis@x.test', quiet: true });
    await updateContact(mgr, r.contactId, { assigneeId: 'rl_h' }); await updateLead(mgr, r.leadId, { assigneeId: 'rl_h' });
    expect((await listLeads(g, { q: 'vis@x.test' })).total).toBe(0);
    await updateLead(mgr, r.leadId, { assigneeId: 'rl_g' });
    expect((await listLeads(g, { q: 'vis@x.test' })).total).toBe(1);
    await updateLead(g, r.leadId, { priority: 'high' });
    expect(await prisma.crmInteraction.count({ where: { contactId: r.contactId, summary: { contains: 'ssigned' } } })).toBeGreaterThan(0);
  });
  const load = async (email: string) => {
    const r = await recordEnquiry(A, { name: email, email, quiet: true }); const o = owner(), h = 'rl_h';
    await updateContact(o, r.contactId, { assigneeId: h }); await updateLead(o, r.leadId, { assigneeId: h });
    await createTask(o, { contactId: r.contactId, title: 'Call', assigneeId: h }); await createOpportunity(o, { contactId: r.contactId, title: 'Deal', assigneeId: h });
    const closed = await prisma.crmLead.create({ data: { orgId: A, contactId: r.contactId, source: 'manual', status: 'lost', assigneeId: h } });
    return { ...r, closed: closed.id };
  };
  const held = async (contactId: string) => ({ contact: (await prisma.crmContact.findUniqueOrThrow({ where: { id: contactId } })).assigneeId, open: (await prisma.crmLead.findFirstOrThrow({ where: { contactId, status: 'new' } })).assigneeId, task: (await prisma.crmContactTask.findFirstOrThrow({ where: { contactId } })).assigneeId, deal: (await prisma.crmOpportunity.findFirstOrThrow({ where: { contactId } })).assigneeId });
  const remove = (transferTo?: string) => removeMember({ orgId: A, actorId: 'rl_o', actorRole: 'owner', targetUserId: 'rl_h', transferTo });
  const rejoin = () => prisma.membership.create({ data: { orgId: A, userId: 'rl_h', role: 'agent' } });

  it('removing someone leaves their open work unassigned, or hands it over, and keeps history', async () => {
    const a = await load('left1@x.test'); const elsewhere = (await resolveContact(B, { name: 'Other', email: 'left1@x.test' })).contact.id; await prisma.crmContact.update({ where: { id: elsewhere }, data: { assigneeId: 'rl_h' } });
    for (const bad of ['rl_h', 'rl_v', 'nobody']) expect((await remove(bad)).ok).toBe(false);
    expect((await held(a.contactId)).contact).toBe('rl_h');
    expect((await remove()).ok).toBe(true);
    expect(await held(a.contactId)).toEqual({ contact: null, open: null, task: null, deal: null });
    expect((await prisma.crmLead.findUniqueOrThrow({ where: { id: a.closed } })).assigneeId).toBe('rl_h');
    expect((await prisma.crmContact.findUniqueOrThrow({ where: { id: elsewhere } })).assigneeId).toBe('rl_h'); // another organization's work is untouched
    await rejoin(); const b = await load('left2@x.test'); expect((await remove('rl_g')).ok).toBe(true);
    expect(await held(b.contactId)).toEqual({ contact: 'rl_g', open: 'rl_g', task: 'rl_g', deal: 'rl_g' });
    await rejoin();
  });
  it('a chat they were answering goes back to waiting for a person', async () => {
    await handleChatMessage(WEB, 'web', 'rl_leaverchat', 'hello'); const chat = await prisma.customAgentChat.findFirstOrThrow({ where: { externalId: 'rl_leaverchat' } });
    const id = (await prisma.crmConversation.findUniqueOrThrow({ where: { chatId: chat.id } })).id; await takeOver(act(A, 'rl_h', 'agent'), id);
    await remove(); await rejoin();
    expect(await prisma.crmConversation.findUniqueOrThrow({ where: { id } })).toMatchObject({ takeoverBy: null, handoffAt: expect.any(Date) });
    expect((await getConversation(owner(), id))).toBeTruthy();
  });
});

describe('appointments', () => {
  it("an agent changes their own and unassigned ones, a colleague's stay as they are, a manager changes any", async () => {
    const diary = async (userId: string | null) => (await prisma.crmStaff.create({ data: { orgId: A, name: userId ?? 'Room', userId } })).id;
    const [mine, theirs, room, left] = [await diary('rl_g'), await diary('rl_h'), await diary(null), await diary('rl_gone')];
    const customer = async (n: string, assigneeId: string | null) => { const id = (await resolveContact(A, { name: n, email: `${n}@x.test` })).contact.id; await prisma.crmContact.update({ where: { id }, data: { assigneeId } }); return id; };
    const [free, hers, own] = [await customer('dfree', null), await customer('dhers', 'rl_h'), await customer('down', 'rl_g')];
    const appt = async (contactId: string, staffId: string | null) => (await prisma.crmAppointment.create({ data: { orgId: A, contactId, staffId, serviceName: 'S', status: 'confirmed', startsAt: new Date(Date.now() + 864e5), endsAt: new Date(Date.now() + 866e5) } })).id;
    const g = act(A, 'rl_g', 'agent'), can = async (who: Actor, id: string) => assertMayChange(who, id).then(() => true, (e) => { expect(e.status).toBe(403); return false; });
    for (const [c, s, expected] of [[hers, mine, true], [own, theirs, true], [free, room, true], [free, null, true], [free, left, true], [free, theirs, false], [hers, room, false], [hers, theirs, false]] as const) {
      const id = await appt(c, s); expect([c, s, await can(g, id)]).toEqual([c, s, expected]);
      expect((await getAppointment(g, id)).canChange).toBe(expected);
      expect(await can(act(A, 'rl_m', 'manager'), id)).toBe(true); expect(await can(act(A, 'rl_v', 'viewer'), id)).toBe(false);
    }
  });
});

describe('appointment emails', () => {
  it('replies go to the business, and the email only invites a reply when somebody will get it', async () => {
    const c = (await resolveContact(A, { name: 'Appt', email: 'appt@x.test' })).contact.id;
    const a = await prisma.crmAppointment.create({ data: { orgId: A, contactId: c, serviceName: 'Check-up', status: 'confirmed', startsAt: new Date(Date.now() + 864e5), endsAt: new Date(Date.now() + 866e5) } });
    const mine = () => st.mails.filter((m) => m.to === 'appt@x.test');
    await notifyBooked(a.id); expect(mine()[0]).toMatchObject({ replyTo: 'desk@clinic.test', html: expect.stringContaining('reply to this email') });
    st.mails.length = 0; st.mailbox = false; await notifyBooked(a.id);
    expect(mine()[0].replyTo).toBeUndefined(); expect(mine()[0].html).not.toContain('reply to this email');
  });
});
