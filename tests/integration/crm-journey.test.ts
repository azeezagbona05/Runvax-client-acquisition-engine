/** From an enquiry to a sale: opportunities, notices, suggestions, handover, answers, automation steps, further emails, and one set of figures. */
import { describe, it, expect, vi, beforeAll } from 'vitest';
let aiJson: Record<string, unknown> | null = null;
const mails: { to: string; subject: string }[] = [];
vi.mock('@/lib/usage', async (o) => ({ ...(await o<typeof import('@/lib/usage')>()), checkAndIncrementAIForUser: async () => ({ ok: !!aiJson }) }));
vi.mock('@/lib/ai', async (o) => ({ ...(await o<typeof import('@/lib/ai')>()), hasProvider: () => !!aiJson, generate: async () => ({ text: JSON.stringify(aiJson) }) }));
vi.mock('@/lib/email', async (o) => ({ ...(await o<typeof import('@/lib/email')>()), createTransporter: () => ({ sendMail: async (m: { to: string; subject: string }) => { mails.push(m); return {}; } }) }));
import { prisma } from '@/lib/prisma';
import { handleChatMessage } from '@/lib/agents/chat';
import { recordEnquiry, resolveContact, updateLead, mergeContacts, type Actor } from '@/lib/crm/core/service';
import { appendMessages, assignConversation, getConversation, receptionistActivity } from '@/lib/crm/core/conversations';
import { createOpportunity, getOpportunity, listPipelines, opportunityFromLead, updateOpportunity } from '@/lib/crm/core/pipeline';
import { createTask } from '@/lib/crm/core/tasks';
import { contactProfile } from '@/lib/crm/core/profile';
import { overview } from '@/lib/crm/core/overview';
import { addIdentity, removeIdentity } from '@/lib/crm/core/identities';
import { decideSuggestion, suggestionsFor } from '@/lib/crm/core/suggestions';
import { markRead, myNotifications, notify, notifyDueTasks, saveNoticeSettings } from '@/lib/crm/core/notify';
import { saveSettings, saveService } from '@/lib/crm/scheduling/config';
import { requestAppointment } from '@/lib/crm/scheduling/service';
import { saveAutomation, setAutomationStatus } from '@/lib/crm/automation/service';
import { fireTrigger, tick } from '@/lib/crm/automation/engine';
import { dashboard } from '@/lib/crm/metrics/metrics';
import { drillDown } from '@/lib/crm/metrics/drill';
import { removeMember } from '@/lib/org/members';

const IDS = ['jn_owner', 'jn_ann', 'jn_bob', 'jn_view'];
let ORG = '', DESK: Awaited<ReturnType<typeof prisma.customAgent.create>>;
const act = (userId: string, role: Actor['role']): Actor => ({ orgId: ORG, userId, role });
const owner = () => act('jn_owner', 'owner'), ann = () => act('jn_ann', 'agent'), bob = () => act('jn_bob', 'agent');
const titles = async (a: Actor) => (await myNotifications(a, 100)).items.map((x) => x.title);
const stage = async (name: string) => (await listPipelines(owner()))[0].stages.find((s) => s.name === name)!.id;
const say = (sid: string, t: string) => handleChatMessage(DESK, 'web', sid, t);
const convOf = async (sid: string) => prisma.crmConversation.findFirstOrThrow({ where: { orgId: ORG, chatId: (await prisma.customAgentChat.findFirstOrThrow({ where: { agentId: DESK.id, externalId: sid } })).id } });
const person = async (tag: string, extra: Record<string, unknown> = {}) => recordEnquiry(ORG, { name: `${tag} Smith`, email: `${tag}@jn.test`.toLowerCase(), service: 'Whitening', ...extra });

beforeAll(async () => {
  process.env.RESEND_API_KEY ||= 'test-only';
  await prisma.organization.deleteMany({ where: { slug: 'jn-main' } });
  await prisma.user.deleteMany({ where: { id: { in: IDS } } });
  for (const id of IDS) await prisma.user.create({ data: { id, email: `${id}@t.test`, name: id, emailVerified: new Date() } });
  ORG = (await prisma.organization.create({ data: { name: 'Clinic', slug: 'jn-main', kind: 'business', createdById: 'jn_owner' } })).id;
  for (const [u, r] of [['jn_owner', 'owner'], ['jn_ann', 'agent'], ['jn_bob', 'agent'], ['jn_view', 'viewer']]) await prisma.membership.create({ data: { orgId: ORG, userId: u, role: r } });
  await saveSettings(owner(), { timezone: 'Africa/Lagos' });
  DESK = await prisma.customAgent.create({ data: { userId: 'jn_owner', orgId: ORG, kind: 'assistant', name: 'Front desk', status: 'active', publicKey: 'rva_jntestkeyjntestkey01', config: { business: { name: 'Clinic', about: 'A dental clinic.' }, skills: ['knowledge', 'leadCapture', 'handoff', 'qualify'], questions: ['What is your budget?', 'When do you need it?'], channels: { web: true, telegram: false, telegramBot: '' } } } });
});

describe('opportunities', () => {
  it('are made from an enquiry once, prefilled, even when two people press at the same moment', async () => {
    const e = await person('Once', { assigneeId: 'jn_ann' });
    await updateLead(owner(), e.leadId, { status: 'qualified', assigneeId: 'jn_ann' });
    const both = await Promise.all([opportunityFromLead(owner(), e.leadId), opportunityFromLead(owner(), e.leadId)]);
    expect(both[0].id).toBe(both[1].id); expect(both.filter((x) => x.existed)).toHaveLength(1);
    expect(await prisma.crmOpportunity.count({ where: { orgId: ORG, leadId: e.leadId } })).toBe(1);
    const o = (await getOpportunity(owner(), both[0].id)).opportunity;
    expect(o).toMatchObject({ contactId: e.contactId, assigneeId: 'jn_ann', status: 'open' }); expect(o.title).toContain('Whitening');
    expect((await contactProfile(owner(), e.contactId)).opportunities[0].leadId).toBe(e.leadId);
  });
  it('keep every move, need a reason when lost, and give the reports their figures', async () => {
    const e = await person('Moves'), id = (await createOpportunity(owner(), { contactId: e.contactId, title: 'Braces', value: 100 })).id;
    await prisma.crmStageChange.updateMany({ where: { opportunityId: id }, data: { at: new Date(Date.now() - 4 * 86_400_000) } });
    await updateOpportunity(owner(), id, { stageId: await stage('Proposal') });
    await expect(updateOpportunity(owner(), id, { stageId: await stage('Lost') })).rejects.toThrow(/why it was lost/i);
    await updateOpportunity(owner(), id, { stageId: await stage('Lost'), lostReason: 'Price: too high' });
    const d = await getOpportunity(owner(), id);
    expect(d.stageTimes[0]).toMatchObject({ stage: 'New', days: 4 }); expect(d.opportunity.lostReason).toBe('Price: too high');
    const r = await dashboard(owner(), { preset: '7d' });
    expect(r.stageDays.find((x) => x.stage === 'New')).toMatchObject({ days: 4, moves: 1 });
    expect(r.breakdowns.lostReasons).toEqual([{ key: 'Price: too high', count: 1 }]);
    expect((await drillDown(owner(), 'lostReason:Price: too high', { preset: '7d' })).total).toBe(1);
  });
});

describe('notices', () => {
  it('reach the right person once, not the one who did it, and can be turned off or emailed', async () => {
    const e = await person('Notice');
    await updateLead(owner(), e.leadId, { assigneeId: 'jn_ann' });
    expect((await titles(ann())).filter((t) => t.includes('Notice Smith'))).toHaveLength(1);
    expect((await titles(owner())).filter((t) => t.startsWith('Assigned to you') && t.includes('Notice Smith'))).toHaveLength(0);
    await updateLead(ann(), e.leadId, { priority: 'high' });
    expect((await titles(ann())).filter((t) => t.includes('Notice Smith'))).toHaveLength(1);
    const n = { kind: 'automation' as const, title: 'Same thing', href: '/crm', key: 'same' };
    expect([await notify(ORG, ['jn_bob'], n), await notify(ORG, ['jn_bob'], n)]).toEqual([1, 0]);
    await saveNoticeSettings(bob(), { muted: ['assigned'], email: ['task_due'] });
    await createTask(owner(), { contactId: e.contactId, title: 'Quiet one', assigneeId: 'jn_bob', dueAt: new Date(Date.now() - 60_000).toISOString() });
    expect((await titles(bob())).some((t) => t === 'Assigned to you: Quiet one')).toBe(false);
    mails.length = 0;
    await Promise.all([notifyDueTasks(), notifyDueTasks()]); await notifyDueTasks();
    expect((await titles(bob())).filter((t) => t === 'Task due: Quiet one')).toHaveLength(1);
    expect(mails.filter((m) => m.to === 'jn_bob@t.test')).toHaveLength(1);
    await markRead(bob()); expect((await myNotifications(bob())).unread).toBe(0); expect((await myNotifications(ann())).unread).toBeGreaterThan(0);
    await saveNoticeSettings(bob(), { muted: [], email: [] });
  });
  it('tell whoever looks after the customer about an appointment they asked for', async () => {
    const e = await person('Appt'); await updateLead(owner(), e.leadId, { assigneeId: 'jn_bob' });
    const s = await saveService(owner(), null, { name: 'Check-up', durationMin: 30 });
    await requestAppointment({ orgId: ORG, source: 'ai_receptionist' } as Parameters<typeof requestAppointment>[0], { contactId: e.contactId, leadId: e.leadId, serviceId: s.id });
    expect((await titles(bob())).filter((t) => t.startsWith('Appointment requested: Appt Smith'))).toHaveLength(1);
    expect((await titles(ann())).some((t) => t.includes('Appointment requested: Appt Smith'))).toBe(false);
    expect((await contactProfile(owner(), e.contactId)).contact.leads[0].fit).toMatchObject({ value: 'hot' });
    expect((await contactProfile(owner(), e.contactId)).contact.leads[0].qualification).toBe('unknown');
  });
});

describe('suggestions', () => {
  it('name their evidence, become a task for the person chosen, and do not come back', async () => {
    const e = await person('Sug'); await updateLead(owner(), e.leadId, { status: 'qualified' });
    const s = (await suggestionsFor(owner(), e.contactId)).find((x) => x.key === `deal:${e.leadId}`)!;
    expect(s.reason).toMatch(/Whitening is qualified/);
    const r = await decideSuggestion(owner(), e.contactId, { key: s.key, decision: 'accept', assigneeId: 'jn_ann' });
    expect(await prisma.crmContactTask.findUniqueOrThrow({ where: { id: r.taskId! } })).toMatchObject({ assigneeId: 'jn_ann', source: 'suggestion', leadId: e.leadId });
    await expect(decideSuggestion(owner(), e.contactId, { key: s.key, decision: 'accept' })).rejects.toThrow(/no longer applies|already/);
    expect((await suggestionsFor(owner(), e.contactId)).some((x) => x.key === s.key)).toBe(false);
    await expect(decideSuggestion(act('jn_view', 'viewer'), e.contactId, { key: 'x', decision: 'dismiss' })).rejects.toThrow(/read-only/);
  });
});

describe('conversations', () => {
  it('keep every message, however long the chat', async () => {
    await say('jn_long_00001', 'Hello, a first question');
    const c = await convOf('jn_long_00001');
    for (let i = 0; i < 10; i++) await appendMessages(c.chatId, Array.from({ length: 40 }, (_, j) => ({ r: j % 2 ? 'a' as const : 'v' as const, t: `line ${i * 40 + j}`, at: Date.now() })));
    expect((await prisma.customAgentChat.findUniqueOrThrow({ where: { id: c.chatId } })).messages).toHaveLength(60);
    const some = await getConversation(owner(), c.id), all = await getConversation(owner(), c.id, { all: true });
    expect(some.messages).toHaveLength(300); expect(some.earlierMessages).toBe(102);
    expect(all.messages).toHaveLength(402); expect(all.earlierMessages).toBe(0);
    expect(all.messages[0].t).toBe('Hello, a first question');
    expect(all.messages.slice(2).map((m) => m.t)).toEqual(Array.from({ length: 400 }, (_, i) => `line ${i}`));
  });
  it('a handover tells the owner once and shows the whole picture', async () => {
    const e = await person('Hand'); await updateLead(owner(), e.leadId, { assigneeId: 'jn_bob' }); await prisma.crmContact.update({ where: { id: e.contactId }, data: { assigneeId: 'jn_bob' } });
    await say('jn_hand_00001', 'Hello, hand@jn.test here, about whitening');
    await say('jn_hand_00001', 'I want to speak to a human'); await say('jn_hand_00001', 'a real person please');
    const c = await convOf('jn_hand_00001');
    expect((await titles(bob())).filter((t) => t.includes('asks for a person'))).toHaveLength(1);
    expect((await titles(ann())).some((t) => t.includes('asks for a person'))).toBe(false);
    expect(c.summary).toMatch(/hand@jn\.test/);
    await opportunityFromLead(owner(), e.leadId);
    const d = await getConversation(bob(), c.id);
    expect(d.suggestions.map((s) => s.title)).toContain('Reply in the chat'); expect(d.opportunities).toHaveLength(1);
    await assignConversation(owner(), c.id, 'jn_ann');
    expect((await titles(ann())).some((t) => t.startsWith('Assigned to you: conversation'))).toBe(true);
  });
  it('answers are kept in the customer’s own words, and staff decide how promising it is', async () => {
    await say('jn_qual_00001', 'Hello, qual@jn.test');
    aiJson = { reply: 'Thank you.', answers: [{ q: 1, a: 'around 500 dollars' }, { q: 2, a: 'next Tuesday morning' }, { q: 9, a: 'around' }] };
    await say('jn_qual_00001', 'We have around 500 dollars'); aiJson = null;
    const c = await convOf('jn_qual_00001'), d = await getConversation(owner(), c.id);
    expect(d.answers.map((x) => [x.q, x.a])).toEqual([['What is your budget?', 'around 500 dollars']]); // the invented date is dropped
    expect(d.fit).toMatchObject({ value: 'warm' }); expect(d.lead!.qualification).toBe('unknown'); expect(d.visitor.answers).toBeUndefined();
    await updateLead(bob(), c.leadId!, { qualification: 'warm' });
    expect(await prisma.crmLead.findUniqueOrThrow({ where: { id: c.leadId! } })).toMatchObject({ qualification: 'warm', qualifiedById: 'jn_bob' });
    expect((await getConversation(owner(), c.id)).fit).toBeNull();
  });
});

describe('further emails and phones', () => {
  it('identify the same person, belong to one contact, and survive a merge', async () => {
    const e = await person('Ident'); const { id } = await addIdentity(owner(), e.contactId, { kind: 'email', value: 'Second@JN.test' });
    expect((await resolveContact(ORG, { name: 'X', email: 'second@jn.test' })).contact.id).toBe(e.contactId);
    const o = await person('Twin');
    await expect(addIdentity(owner(), o.contactId, { kind: 'email', value: 'second@jn.test' })).rejects.toThrow(/Another contact/);
    await mergeContacts(owner(), e.contactId, o.contactId);
    expect((await resolveContact(ORG, { name: 'X', email: 'twin@jn.test' })).contact.id).toBe(e.contactId);
    await removeIdentity(owner(), e.contactId, id);
    expect((await resolveContact(ORG, { name: 'X', email: 'second@jn.test' })).contact.id).not.toBe(e.contactId);
  });
});

describe('automation steps inside the CRM', () => {
  it('run once each without a mailbox, are logged, and respect who already has the customer', async () => {
    const a = await saveAutomation(owner(), null, { kind: 'email', name: 'Won', trigger: 'deal_won', steps: [{ delayMinutes: 0, mode: 'assign', config: { to: 'jn_ann' } }, { delayMinutes: 0, mode: 'task', subject: 'Send the welcome pack', config: { to: 'owner', dueDays: 2 } }, { delayMinutes: 0, mode: 'notify', subject: 'A sale was won', config: { to: 'jn_bob' } }] });
    await setAutomationStatus(owner(), a.id, 'activate');
    const e = await person('Won'); await prisma.crmContact.update({ where: { id: e.contactId }, data: { assigneeId: null } });
    const { id } = await opportunityFromLead(owner(), e.leadId);
    await prisma.crmOpportunity.update({ where: { id }, data: { assigneeId: null } });
    await updateOpportunity(owner(), id, { stageId: await stage('Won') });
    await vi.waitFor(async () => expect(await prisma.crmAutomationSend.count({ where: { orgId: ORG, run: { automationId: a.id }, status: 'done' } })).toBe(3), { timeout: 8000 });
    await fireTrigger(ORG, 'deal_won', { contactId: e.contactId, leadId: e.leadId, opportunityId: id, refKey: `won:${id}` }); await Promise.all([tick(), tick()]);
    const tasks = await prisma.crmContactTask.findMany({ where: { orgId: ORG, title: 'Send the welcome pack' } });
    expect(tasks).toHaveLength(1); expect(tasks[0]).toMatchObject({ assigneeId: 'jn_ann', opportunityId: id, source: 'automation' });
    expect((await titles(bob())).filter((t) => t === 'A sale was won')).toHaveLength(1);
    expect((await prisma.crmContact.findUniqueOrThrow({ where: { id: e.contactId } })).assigneeId).toBe('jn_ann');
    await expect(saveAutomation(owner(), null, { kind: 'email', name: 'Bad', trigger: 'deal_won', steps: [{ mode: 'task', subject: 'x', config: { to: 'jn_view' } }] })).rejects.toThrow(/on the team/);
  });
});

describe('figures', () => {
  it('are the same on every screen, and lead to the records', async () => {
    const c = await convOf('jn_qual_00001'); const { id } = await opportunityFromLead(owner(), c.leadId!);
    await updateOpportunity(owner(), id, { value: 250 }); await updateOpportunity(owner(), id, { stageId: await stage('Won') });
    // Typed in by a person: not the receptionist's, whatever source was chosen.
    await prisma.crmLead.create({ data: { orgId: ORG, contactId: c.contactId!, source: 'ai_receptionist', createdById: 'jn_owner' } });
    await prisma.crmAppointment.createMany({ data: [['confirmed', 'ai_receptionist'], ['cancelled', 'ai_receptionist'], ['confirmed', 'manual']].map(([status, source]) => ({ orgId: ORG, contactId: c.contactId!, status, source, startsAt: new Date(), endsAt: new Date() })) });
    for (const days of [7, 30, 90]) {
      const preset = `${days}d`, act_ = await receptionistActivity(owner(), days), rep = await dashboard(owner(), { preset }), over = await overview(owner(), { preset });
      const fig = (k: string) => rep.groups.flatMap((g) => g.metrics).find((m) => m.id === k)?.value;
      expect([act_.leadsCaptured, act_.appointmentsBooked, act_.salesWon, act_.conversations]).toEqual([fig('aiLeads'), fig('aiBooked'), fig('aiWon'), fig('convs')]);
      expect(over.metrics.appointments.value).toBe(fig('apptBooked')); expect(act_.series).toHaveLength(days);
      for (const k of ['aiLeads', 'aiBooked', 'aiWon', 'apptBooked']) expect((await drillDown(owner(), k, { from: act_.from, to: act_.to })).total).toBe(fig(k));
      expect(act_.salesWon).toBe(1); expect(act_.salesValue[0].value).toBe(250); expect(act_.appointmentsBooked).toBe(2);
    }
  });
});

it('someone who leaves takes no notices with them, and whoever takes over their work is told', async () => {
  const e = await person('Leaver'); await updateLead(owner(), e.leadId, { assigneeId: 'jn_bob' });
  expect(await removeMember({ orgId: ORG, actorId: 'jn_owner', actorRole: 'owner', targetUserId: 'jn_bob', transferTo: 'jn_ann' })).toMatchObject({ ok: true });
  expect(await prisma.crmNotification.count({ where: { orgId: ORG, userId: 'jn_bob' } })).toBe(0);
  expect((await titles(ann())).some((t) => t.includes("a colleague's work"))).toBe(true);
});
