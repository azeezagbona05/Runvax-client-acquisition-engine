import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';

type Mail = { to: string; subject: string; text: string; html: string; headers?: Record<string, string> };
const mails: Mail[] = []; let smtpFails = 0; let mailboxOn = true;
vi.mock('@/lib/org/integrations', async (orig) => ({ ...(await orig<typeof import('@/lib/org/integrations')>()), loadOrgMailbox: async () => (mailboxOn ? { fromAddress: 'team@clinic.test', fromName: 'Clinic', transport: { sendMail: async (m: Mail) => { if (smtpFails > 0) { smtpFails--; throw new Error('smtp down'); } mails.push(m); return {}; } } } : null) }));
let aiOut: unknown = { subject: 'Checking in', body: 'Hello Ada, just checking in about your visit. Let us know if you have questions. Clinic' }; let aiOn = true;
vi.mock('@/lib/ai', async (orig) => ({ ...(await orig<typeof import('@/lib/ai')>()), hasProvider: () => aiOn, generate: async () => ({ text: JSON.stringify(aiOut) }) }));
vi.mock('@/lib/usage', async (orig) => ({ ...(await orig<typeof import('@/lib/usage')>()), checkAndIncrementAIForUser: async () => ({ ok: true }) }));
vi.mock('@/lib/email', async (orig) => ({ ...(await orig<typeof import('@/lib/email')>()), createTransporter: () => ({ sendMail: async () => ({}) }) }));

import { NextRequest } from 'next/server';
import { prisma } from '@/lib/prisma';
import { saveAutomation, setAutomationStatus, runAction, decideSend, enrolManually, listRuns, listApprovals, setContactOptOut, deleteAutomation } from '@/lib/crm/automation/service';
import { fireTrigger, tick, deliverSend, enrol } from '@/lib/crm/automation/engine';
import { verifyUnsub, unsubUrl } from '@/lib/crm/automation/optout';
import { renderTemplate, unknownVars } from '@/lib/crm/automation/compose';
import { GET as unsubGet, POST as unsubPost } from '@/app/api/unsubscribe/crm/route';
import { saveSettings, saveService, saveStaff } from '@/lib/crm/scheduling/config';
import { book, cancel, type BookCtx } from '@/lib/crm/scheduling/service';
import { recordEnquiry, resolveContact, type Actor } from '@/lib/crm/core/service';

let ORG = '', OTHER = '', n = 0;
const owner = (o = ORG): Actor => ({ orgId: o, userId: 'au_owner', role: 'owner' });
const manager: Actor = { get orgId() { return ORG; }, userId: 'au_mgr', role: 'manager' } as Actor;
const agent: Actor = { get orgId() { return ORG; }, userId: 'au_agent', role: 'agent' } as Actor;
const viewer: Actor = { get orgId() { return ORG; }, userId: 'au_view', role: 'viewer' } as Actor;
const step = (o: Record<string, unknown> = {}) => ({ delayMinutes: 0, subject: 'Hi {{firstName}}', body: 'Hello {{firstName}}, thanks for contacting {{business}}.', ...o });
const mkAuto = async (o: Record<string, unknown> = {}) => { const a = await saveAutomation(owner(), null, { kind: 'followup', name: `A${++n}`, trigger: 'lead_created', windowStart: 0, windowEnd: 24, weekdaysOnly: false, steps: [step()], ...o }); await setAutomationStatus(owner(), a.id, 'activate'); return a; };
const mkContact = async (tag: string, email = true) => (await resolveContact(ORG, { name: `${tag} Smith`, email: email ? `${tag}@au.test` : undefined, phone: email ? undefined : '0803' + String(Math.floor(Math.random() * 9e6 + 1e6)) })).contact.id;
const lead = async (cid: string) => (await prisma.crmLead.create({ data: { orgId: ORG, contactId: cid, source: 'manual', service: 'Whitening' } })).id;
const runOf = (autoId: string, cid: string) => prisma.crmAutomationRun.findFirstOrThrow({ where: { automationId: autoId, contactId: cid } });
const sendsOf = (runId: string) => prisma.crmAutomationSend.findMany({ where: { runId }, orderBy: { stepPosition: 'asc' } });
const lagos = (iso: string) => new Date(iso); // all tests state the instant explicitly (UTC); Lagos is UTC+1

beforeAll(async () => {
  await prisma.organization.deleteMany({ where: { slug: { in: ['au-main', 'au-other'] } } });
  await prisma.user.deleteMany({ where: { id: { in: ['au_owner', 'au_mgr', 'au_agent', 'au_view'] } } });
  for (const id of ['au_owner', 'au_mgr', 'au_agent', 'au_view']) await prisma.user.create({ data: { id, email: `${id}@t.test`, name: id, emailVerified: new Date() } });
  ORG = (await prisma.organization.create({ data: { name: 'Clinic', slug: 'au-main', kind: 'business', createdById: 'au_owner' } })).id;
  OTHER = (await prisma.organization.create({ data: { name: 'Other', slug: 'au-other', kind: 'business', createdById: 'au_owner' } })).id;
  for (const [u, r] of [['au_owner', 'owner'], ['au_mgr', 'manager'], ['au_agent', 'agent'], ['au_view', 'viewer']]) await prisma.membership.create({ data: { orgId: ORG, userId: u, role: r } });
  await prisma.orgIntegration.create({ data: { orgId: ORG, provider: 'mailbox', status: 'connected', connectedById: 'au_owner' } });
  await saveSettings(owner(), { timezone: 'Africa/Lagos' });
});
beforeEach(() => { mails.length = 0; smtpFails = 0; mailboxOn = true; aiOn = true; aiOut = { subject: 'Checking in', body: 'Hello Ada, just checking in about your visit. Let us know if you have questions. Clinic' }; });

describe('helpers', () => {
  it('renders variables with fallbacks and reports what is missing; flags unknown names', () => {
    expect(renderTemplate('Hi {{firstName}}, {{service|your visit}}', {}).text).toBe('Hi there, your visit');
    expect(renderTemplate('At {{appointmentTime}}', {}).missing).toEqual(['appointmentTime']);
    expect(unknownVars('{{firstName}} {{coupon}} {{ nope|x }}').sort()).toEqual(['coupon', 'nope']);
  });
});

describe('setting up', () => {
  it('validates, and keeps dangerous switches with the right roles', async () => {
    await expect(saveAutomation(agent, null, { kind: 'followup', name: 'x', trigger: 'lead_created', steps: [step()] })).rejects.toThrow(/managers/);
    await expect(saveAutomation(owner(), null, { kind: 'followup', name: 'x', trigger: 'lead_created', steps: [step({ body: 'Use code {{coupon}}' })] })).rejects.toThrow(/does not exist/);
    await expect(saveAutomation(owner(), null, { kind: 'followup', name: 'x', trigger: 'lead_created', steps: [] })).rejects.toThrow(/at least one/);
    await expect(saveAutomation(owner(), null, { kind: 'followup', name: 'x', trigger: 'appointment_confirmed', steps: [step()] })).rejects.toThrow(/not available/);
    await expect(saveAutomation(manager, null, { kind: 'followup', name: 'x', trigger: 'lead_created', requireApproval: false, steps: [step()] })).rejects.toThrow(/owner or admin/);
    const a = await saveAutomation(manager, null, { kind: 'followup', name: 'Draft', trigger: 'lead_created', steps: [step()] });
    expect(a.status).toBe('draft'); expect(a.requireApproval).toBe(true); expect(a.stopOn).toEqual(['replied', 'booked', 'converted', 'lost']);
    await expect(deleteAutomation(manager, a.id)).resolves.toBeUndefined();
  });
  it('cannot be switched on without a connected shared mailbox, and is organization-scoped', async () => {
    const a = await saveAutomation(owner(OTHER), null, { kind: 'email', name: 'Other', trigger: 'lead_created', steps: [step()] });
    await expect(setAutomationStatus(owner(OTHER), a.id, 'activate')).rejects.toThrow(/shared mailbox/);
    await expect(setAutomationStatus(owner(), a.id, 'activate')).rejects.toThrow(/not found/i);
    await expect(runAction(agent, 'nope', 'pause')).rejects.toThrow(/Not found/);
  });
});

describe('enrolment', () => {
  it('starts on the trigger, only for people who can be emailed, once at a time', async () => {
    const a = await mkAuto({ conditions: { sources: ['ai_receptionist'] } });
    const c1 = await mkContact('en1'), c2 = await mkContact('en2', false), c3 = await mkContact('en3');
    await prisma.crmContact.update({ where: { id: c3 }, data: { emailOptOutAt: new Date() } });
    const l1 = await lead(c1); await prisma.crmLead.update({ where: { id: l1 }, data: { source: 'ai_receptionist' } });
    expect(await fireTrigger(ORG, 'lead_created', { contactId: c1, leadId: l1 })).toBe(1);
    expect(await fireTrigger(ORG, 'lead_created', { contactId: c1, leadId: l1 })).toBe(0);
    expect(await fireTrigger(ORG, 'lead_created', { contactId: c2, leadId: await lead(c2) })).toBe(0);   // no email
    expect(await fireTrigger(ORG, 'lead_created', { contactId: c3, leadId: await lead(c3) })).toBe(0);   // unsubscribed
    expect(await fireTrigger(OTHER, 'lead_created', { contactId: c1, leadId: l1 })).toBe(0);             // other organization
    const wrongSource = await mkContact('en4'); await prisma.crmLead.create({ data: { orgId: ORG, contactId: wrongSource, source: 'manual' } });
    expect(await fireTrigger(ORG, 'lead_created', { contactId: wrongSource, leadId: (await prisma.crmLead.findFirstOrThrow({ where: { contactId: wrongSource } })).id })).toBe(0);
    expect((await runOf(a.id, c1)).status).toBe('active');
    await setAutomationStatus(owner(), a.id, 'archive');
  });
  it('a real new enquiry starts the automation through recordEnquiry', async () => {
    const a = await mkAuto();
    const r = await recordEnquiry(ORG, { name: 'Real Lead', email: 'reallead@au.test', source: 'website_form', sourceRef: `rl-${Date.now()}` });
    await new Promise((res) => setTimeout(res, 400));
    expect((await runOf(a.id, r.contactId)).leadId).toBe(r.leadId);
    await setAutomationStatus(owner(), a.id, 'archive');
  });
});

describe('approval, sending and sequencing', () => {
  it('drafts for approval, sends only after a person approves (with their edit), then waits the delay for the next message', async () => {
    const a = await mkAuto({ steps: [step(), step({ delayMinutes: 120, subject: 'Second', body: 'Second note, {{firstName}}.' })] });
    const c = await mkContact('ap1'); await enrol((await prisma.crmAutomation.findUniqueOrThrow({ where: { id: a.id }, include: { steps: true } })), { contactId: c, leadId: await lead(c) });
    await tick();
    const run = await runOf(a.id, c); const [s0] = await sendsOf(run.id);
    expect(s0.status).toBe('pending_approval'); expect(s0.subject).toBe('Hi ap1'); expect(s0.body).toContain('thanks for contacting Clinic'); expect(mails).toHaveLength(0);
    expect(run.nextAt).toBeNull();
    expect((await listApprovals(viewer)).some((x) => x.id === s0.id)).toBe(true);
    await expect(decideSend(viewer, s0.id, { action: 'approve' })).rejects.toThrow(/role/);
    await expect(decideSend(agent, s0.id, { action: 'approve', body: 'Hello {{firstName}}' })).rejects.toThrow(/placeholders/);
    expect(await decideSend(agent, s0.id, { action: 'approve', subject: 'Edited subject', body: 'Edited body for you.' })).toEqual({ status: 'sent' });
    expect(mails).toHaveLength(1);
    const m = mails[0]; expect(m.to).toBe('ap1@au.test'); expect(m.subject).toBe('Edited subject');
    expect(m.text).toContain('Edited body for you.'); expect(m.text).toMatch(/api\/unsubscribe\/crm\?o=/); expect(m.html).toContain('Unsubscribe');
    expect(m.headers?.['List-Unsubscribe']).toMatch(/unsubscribe\/crm/); expect(m.headers?.['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click');
    const after = await runOf(a.id, c); expect(after.currentStep).toBe(1); expect(after.status).toBe('active');
    expect(after.nextAt!.getTime() - Date.now()).toBeGreaterThan(119 * 60_000);
    expect((await prisma.crmInteraction.findMany({ where: { contactId: c, kind: 'automation' } })).length).toBe(1);
    // second message: due after the wait, drafted again, 24h contact gap holds it after approval
    await prisma.crmAutomationRun.update({ where: { id: run.id }, data: { nextAt: new Date() } });
    await tick(); const s1 = (await sendsOf(run.id))[1]; expect(s1.status).toBe('pending_approval');
    expect(await decideSend(agent, s1.id, { action: 'approve' })).toEqual({ status: 'scheduled' });
    expect(mails).toHaveLength(1);
    await setAutomationStatus(owner(), a.id, 'archive');
  });
  it('rejecting skips that message and carries on; the last message completes the run', async () => {
    const a = await mkAuto({ steps: [step(), step({ subject: 'Two', body: 'Two' })] });
    const c = await mkContact('ap2'); await enrol(await prisma.crmAutomation.findUniqueOrThrow({ where: { id: a.id }, include: { steps: true } }), { contactId: c });
    await tick(); const run = await runOf(a.id, c);
    await decideSend(agent, (await sendsOf(run.id))[0].id, { action: 'reject' });
    expect((await sendsOf(run.id))[0].skipReason).toBe('rejected'); expect((await runOf(a.id, c)).currentStep).toBe(1);
    await prisma.crmAutomationRun.update({ where: { id: run.id }, data: { nextAt: new Date() } });
    await tick(); await decideSend(agent, (await sendsOf(run.id))[1].id, { action: 'reject' });
    expect((await runOf(a.id, c)).status).toBe('completed');
    await setAutomationStatus(owner(), a.id, 'archive');
  });
  it('sends without approval only when an owner or admin allowed it, and only inside the send window', async () => {
    const a = await mkAuto({ requireApproval: false, windowStart: 9, windowEnd: 17, weekdaysOnly: true });
    const c = await mkContact('win1'); await enrol(await prisma.crmAutomation.findUniqueOrThrow({ where: { id: a.id }, include: { steps: true } }), { contactId: c });
    const sat = lagos('2027-03-06T10:00:00Z'), mon9pm = lagos('2027-03-08T20:00:00Z'), monNoon = lagos('2027-03-08T11:00:00Z'); // Sat, Mon 21:00 and Mon 12:00 Lagos
    const run = await runOf(a.id, c);
    // the test clock is in the future, so write the drafted message by hand, aged to match that clock
    const s = await prisma.crmAutomationSend.create({ data: { orgId: ORG, runId: run.id, contactId: c, stepPosition: 0, status: 'scheduled', toEmail: 'win1@au.test', subject: 'Win', body: 'Win body', createdAt: new Date(sat.getTime() - 3_600_000) } });
    await prisma.crmAutomationRun.update({ where: { id: run.id }, data: { nextAt: null } });
    await tick(sat); expect((await sendsOf(run.id))[0].status).toBe('scheduled'); expect(mails).toHaveLength(0);   // Saturday: weekdays only
    await tick(mon9pm); expect(mails).toHaveLength(0);                                                           // after hours
    await tick(monNoon); expect(mails).toHaveLength(1); expect((await sendsOf(run.id))[0].status).toBe('sent'); void s;
    await setAutomationStatus(owner(), a.id, 'archive');
  });
  it('holds while there is no shared mailbox, then sends once there is; retries a failing server and gives up after three', async () => {
    const a = await mkAuto({ requireApproval: false });
    const c = await mkContact('mb1'); await enrol(await prisma.crmAutomation.findUniqueOrThrow({ where: { id: a.id }, include: { steps: true } }), { contactId: c });
    mailboxOn = false; await tick(); const run = await runOf(a.id, c);
    let s = (await sendsOf(run.id))[0]; expect(s.status).toBe('scheduled'); expect(s.error).toMatch(/mailbox/); expect(mails).toHaveLength(0);
    mailboxOn = true; smtpFails = 1; await tick(); s = (await sendsOf(run.id))[0]; expect(s.status).toBe('scheduled'); expect(s.attempts).toBe(1);
    await tick(); expect((await sendsOf(run.id))[0].status).toBe('sent'); expect(mails).toHaveLength(1);
    const c2 = await mkContact('mb2'); await enrol(await prisma.crmAutomation.findUniqueOrThrow({ where: { id: a.id }, include: { steps: true } }), { contactId: c2 });
    smtpFails = 9; await tick(); await tick(); await tick();
    const r2 = await runOf(a.id, c2); expect((await sendsOf(r2.id))[0].status).toBe('failed'); expect(r2.status).toBe('stopped'); expect(r2.stopReason).toBe('send_failed');
    smtpFails = 0; await setAutomationStatus(owner(), a.id, 'archive');
  });
  it('never emails the same person twice inside 24 hours, across automations', async () => {
    const a1 = await mkAuto({ requireApproval: false }), a2 = await mkAuto({ requireApproval: false, name: 'second' });
    const c = await mkContact('gap1');
    for (const a of [a1, a2]) await enrol(await prisma.crmAutomation.findUniqueOrThrow({ where: { id: a.id }, include: { steps: true } }), { contactId: c });
    await tick(); expect(mails.filter((m) => m.to === 'gap1@au.test')).toHaveLength(1);
    await tick(); expect(mails.filter((m) => m.to === 'gap1@au.test')).toHaveLength(1);
    await setAutomationStatus(owner(), a1.id, 'archive'); await setAutomationStatus(owner(), a2.id, 'archive');
  });
  it('skips a message that needs a value we do not have, instead of sending a blank', async () => {
    const a = await mkAuto({ requireApproval: false, steps: [step({ body: 'See you at {{appointmentTime}}.' }), step({ subject: 'Next', body: 'Next one' })] });
    const c = await mkContact('mv1'); await enrol(await prisma.crmAutomation.findUniqueOrThrow({ where: { id: a.id }, include: { steps: true } }), { contactId: c });
    await tick(); const run = await runOf(a.id, c); const [s0] = await sendsOf(run.id);
    expect(s0.status).toBe('skipped'); expect(s0.skipReason).toBe('missing:appointmentTime'); expect(mails).toHaveLength(0); expect(run.currentStep).toBe(1);
    await setAutomationStatus(owner(), a.id, 'archive');
  });
});

describe('AI-written messages', () => {
  it('are always held for approval, even when the automation does not require it', async () => {
    const a = await mkAuto({ requireApproval: false, steps: [{ delayMinutes: 0, mode: 'ai', instructions: 'Ask if they still want to book.' }] });
    const c = await mkContact('ai1'); await enrol(await prisma.crmAutomation.findUniqueOrThrow({ where: { id: a.id }, include: { steps: true } }), { contactId: c, leadId: await lead(c) });
    await tick(); const s = (await sendsOf((await runOf(a.id, c)).id))[0];
    expect(s.status).toBe('pending_approval'); expect(s.aiDrafted).toBe(true); expect(s.subject).toBe('Checking in'); expect(mails).toHaveLength(0);
    await setAutomationStatus(owner(), a.id, 'archive');
  });
  it('rejects unusable output, strips links, and falls back to the template or skips when AI is off', async () => {
    const a = await mkAuto({ steps: [{ delayMinutes: 0, mode: 'ai', instructions: 'Nudge.', subject: 'Fallback {{firstName}}', body: 'Fallback body for {{firstName}}.' }] });
    const c = await mkContact('ai2'); await enrol(await prisma.crmAutomation.findUniqueOrThrow({ where: { id: a.id }, include: { steps: true } }), { contactId: c });
    aiOut = { subject: 'Hi', body: 'Visit https://evil.test/now and see {{x}} for a big discount' }; await tick();
    const s = (await sendsOf((await runOf(a.id, c)).id))[0]; expect(s.aiDrafted).toBe(false); expect(s.subject).toBe('Fallback ai2');
    const b = await mkAuto({ steps: [{ delayMinutes: 0, mode: 'ai', instructions: 'Nudge.' }] });
    const c2 = await mkContact('ai3'); await enrol(await prisma.crmAutomation.findUniqueOrThrow({ where: { id: b.id }, include: { steps: true } }), { contactId: c2 });
    aiOn = false; await tick(); expect((await sendsOf((await runOf(b.id, c2)).id))[0].skipReason).toBe('ai_unavailable');
    await setAutomationStatus(owner(), a.id, 'archive'); await setAutomationStatus(owner(), b.id, 'archive');
  });
});

describe('stop conditions', () => {
  const start = async (tag: string, o: Record<string, unknown> = {}) => {
    const a = await mkAuto({ requireApproval: false, steps: [step({ delayMinutes: 60 }), step({ subject: 'Later', body: 'Later' })], ...o });
    const c = await mkContact(tag); const l = await lead(c);
    await enrol(await prisma.crmAutomation.findUniqueOrThrow({ where: { id: a.id }, include: { steps: true } }), { contactId: c, leadId: l });
    const run = await runOf(a.id, c); await prisma.crmAutomationRun.update({ where: { id: run.id }, data: { enrolledAt: new Date(Date.now() - 3_600_000) } });
    return { a, c, l, run };
  };
  const due = async (runId: string) => { await prisma.crmAutomationRun.update({ where: { id: runId }, data: { nextAt: new Date() } }); await tick(); };
  const why = async (runId: string) => (await prisma.crmAutomationRun.findUniqueOrThrow({ where: { id: runId } })).stopReason;

  it('stops when the customer replies in chat', async () => {
    const { c, run } = await start('st1');
    const agentRow = await prisma.customAgent.create({ data: { userId: 'au_owner', orgId: ORG, kind: 'assistant', name: 'D', status: 'active', publicKey: `rva_au${Date.now()}aaaaaaaaaaaa`.slice(0, 24), config: {} } });
    const chat = await prisma.customAgentChat.create({ data: { agentId: agentRow.id, userId: 'au_owner', channel: 'web', externalId: `au-${Date.now()}`, visitor: {}, messages: [], status: 'open' } });
    await prisma.crmConversation.create({ data: { orgId: ORG, chatId: chat.id, agentId: agentRow.id, channel: 'web', contactId: c, lastVisitorAt: new Date() } });
    await due(run.id); expect(await why(run.id)).toBe('replied'); expect(mails).toHaveLength(0);
  });
  it('stops when they book, convert, are lost or unsubscribe, and ignores things that happened before enrolment', async () => {
    const t1 = await start('st2');
    await prisma.crmAppointment.create({ data: { orgId: ORG, contactId: t1.c, serviceName: 'X', startsAt: new Date(Date.now() + 86_400_000), endsAt: new Date(Date.now() + 90_000_000), status: 'confirmed' } });
    await due(t1.run.id); expect(await why(t1.run.id)).toBe('booked');
    const t2 = await start('st3'); await prisma.crmLead.update({ where: { id: t2.l }, data: { status: 'converted' } });
    await due(t2.run.id); expect(await why(t2.run.id)).toBe('converted');
    const t3 = await start('st4'); await prisma.crmLead.update({ where: { id: t3.l }, data: { status: 'lost' } });
    await due(t3.run.id); expect(await why(t3.run.id)).toBe('lost');
    const t4 = await start('st5'); await setContactOptOut(agent, t4.c, true);
    expect(await why(t4.run.id)).toBe('opted_out'); expect((await prisma.crmContact.findUniqueOrThrow({ where: { id: t4.c } })).emailOptOutAt).not.toBeNull();
    const t5 = await start('st6', { stopOn: ['replied'] }); await prisma.crmLead.update({ where: { id: t5.l }, data: { status: 'converted' } });
    await due(t5.run.id); expect(await why(t5.run.id)).toBeNull(); // this automation does not stop on conversion
    expect(mails.map((m) => m.to)).toEqual(['st6@au.test']);
  });
  it('re-checks at the moment of sending: a reply between drafting and approval cancels the message', async () => {
    const a = await mkAuto({ steps: [step()] }); const c = await mkContact('st7');
    await enrol(await prisma.crmAutomation.findUniqueOrThrow({ where: { id: a.id }, include: { steps: true } }), { contactId: c });
    await tick(); const run = await runOf(a.id, c); const s = (await sendsOf(run.id))[0]; expect(s.status).toBe('pending_approval');
    await prisma.crmInteraction.create({ data: { orgId: ORG, contactId: c, kind: 'reply', summary: 'They wrote back', occurredAt: new Date(Date.now() + 1000) } });
    await decideSend(agent, s.id, { action: 'approve' });
    expect(mails).toHaveLength(0); expect((await sendsOf(run.id))[0].skipReason).toBe('replied'); expect((await runOf(a.id, c)).status).toBe('stopped');
    await setAutomationStatus(owner(), a.id, 'archive');
  });
  it('an appointment that was cancelled stops its confirmation-style emails', async () => {
    const a = await mkAuto({ kind: 'email', trigger: 'appointment_confirmed', requireApproval: false, stopOn: ['replied'], steps: [step({ delayMinutes: 30, body: 'See you {{appointmentTime}}' })] });
    const c = await mkContact('st8');
    const ap = await prisma.crmAppointment.create({ data: { orgId: ORG, contactId: c, serviceName: 'X', startsAt: new Date(Date.now() + 86_400_000), endsAt: new Date(Date.now() + 90_000_000), status: 'confirmed' } });
    expect(await fireTrigger(ORG, 'appointment_confirmed', { contactId: c, appointmentId: ap.id })).toBe(1);
    await prisma.crmAppointment.update({ where: { id: ap.id }, data: { status: 'cancelled' } });
    const run = await runOf(a.id, c); await prisma.crmAutomationRun.update({ where: { id: run.id }, data: { nextAt: new Date() } }); await tick();
    expect((await runOf(a.id, c)).stopReason).toBe('appointment_changed'); expect(mails).toHaveLength(0);
    await setAutomationStatus(owner(), a.id, 'archive');
  });
});

describe('monitor controls', () => {
  it('pausing a run or an automation holds everything; resume continues; cancel ends it; archive ends all', async () => {
    const a = await mkAuto({ requireApproval: false });
    const c = await mkContact('mc1'); await enrol(await prisma.crmAutomation.findUniqueOrThrow({ where: { id: a.id }, include: { steps: true } }), { contactId: c });
    const run = await runOf(a.id, c);
    await expect(runAction(viewer, run.id, 'pause')).rejects.toThrow(/role/);
    await runAction(agent, run.id, 'pause'); await tick(); expect(mails).toHaveLength(0);
    await runAction(agent, run.id, 'resume'); await setAutomationStatus(owner(), a.id, 'pause'); await tick(); expect(mails).toHaveLength(0);
    await setAutomationStatus(owner(), a.id, 'activate'); await tick(); expect(mails).toHaveLength(1);
    const c2 = await mkContact('mc2'); const r2 = await enrol(await prisma.crmAutomation.findUniqueOrThrow({ where: { id: a.id }, include: { steps: true } }), { contactId: c2 });
    await runAction(agent, r2!.id, 'cancel'); expect((await runOf(a.id, c2)).stopReason).toBe('cancelled_by_staff');
    await expect(runAction(agent, r2!.id, 'pause')).rejects.toThrow(/ended/);
    const c3 = await mkContact('mc3'); const r3 = await enrol(await prisma.crmAutomation.findUniqueOrThrow({ where: { id: a.id }, include: { steps: true } }), { contactId: c3 });
    await runAction(agent, r3!.id, 'replied'); expect((await runOf(a.id, c3)).stopReason).toBe('replied');
    expect((await prisma.crmInteraction.findFirst({ where: { contactId: c3, kind: 'reply' } }))).not.toBeNull();
    await setAutomationStatus(owner(), a.id, 'archive');
  });
  it('manual enrolment respects email, unsubscribe and duplicates; agents see only the contacts they may', async () => {
    const a = await mkAuto({ trigger: 'manual', requireApproval: true });
    const c = await mkContact('me1'); const run = await enrolManually(agent, a.id, c); expect(run.status).toBe('active');
    await expect(enrolManually(agent, a.id, c)).rejects.toThrow(/already/);
    await expect(enrolManually(agent, a.id, await mkContact('me2', false))).rejects.toThrow(/no email/);
    const hidden = await mkContact('me3'); await prisma.crmContact.update({ where: { id: hidden }, data: { assigneeId: 'au_mgr' } });
    await expect(enrolManually(agent, a.id, hidden)).rejects.toThrow(/not found/i);
    await enrolManually(manager, a.id, hidden);
    const seenByAgent = (await listRuns(agent, { automationId: a.id })).map((r) => r.contactId), seenByManager = (await listRuns(manager, { automationId: a.id })).map((r) => r.contactId);
    expect(seenByAgent).toContain(c); expect(seenByAgent).not.toContain(hidden); expect(seenByManager).toContain(hidden);
    await expect(setContactOptOut(agent, c, false)).rejects.toThrow(/managers/);
    await setContactOptOut(agent, c, true); await setContactOptOut(manager, c, false);
    expect((await prisma.crmContact.findUniqueOrThrow({ where: { id: c } })).emailOptOutAt).toBeNull();
    await setAutomationStatus(owner(), a.id, 'archive');
  });
  it('starts "gone quiet" follow-ups for stale open leads only', async () => {
    const a = await mkAuto({ trigger: 'lead_inactive', inactiveDays: 3, requireApproval: true });
    const stale = await mkContact('qi1'), fresh = await mkContact('qi2');
    const ls = await lead(stale), lf = await lead(fresh);
    await prisma.crmLead.update({ where: { id: ls }, data: { createdAt: new Date(Date.now() - 10 * 86_400_000), lastInteractionAt: new Date(Date.now() - 5 * 86_400_000) } });
    await tick();
    expect((await prisma.crmAutomationRun.findMany({ where: { automationId: a.id } })).map((r) => r.contactId)).toEqual([stale]);
    void lf; await tick(); expect(await prisma.crmAutomationRun.count({ where: { automationId: a.id } })).toBe(1); // no duplicate on the next pass
    await setAutomationStatus(owner(), a.id, 'archive');
  });
});

describe('scheduling hooks', () => {
  it('booking and cancelling an appointment start their automations', async () => {
    const svc = (await saveService(owner(), null, { name: 'Check-up', durationMin: 30 })).id;
    await saveSettings(owner(), { minNoticeMinutes: 0, slotStepMinutes: 60, confirmationPolicy: 'auto' });
    const staff = (await saveStaff(owner(), null, { name: 'Dr H', rules: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ kind: 'hours', weekday, startMin: 540, endMin: 1020 })), serviceIds: [svc] })).id;
    const booked = await mkAuto({ kind: 'email', trigger: 'appointment_booked', stopOn: ['replied'], steps: [step({ subject: 'Booked', body: 'Booked: {{appointmentTime}} with {{staffName}}' })] });
    const cancelled = await mkAuto({ kind: 'email', trigger: 'appointment_cancelled', stopOn: ['replied'], steps: [step({ subject: 'Sorry', body: 'Cancelled {{service}}' })] });
    const c = await mkContact('hk1'); const ctx: BookCtx = { orgId: ORG, userId: 'au_owner', role: 'owner', source: 'manual', byStaff: true };
    const start = new Date(Date.now() + 5 * 86_400_000); start.setUTCHours(10, 0, 0, 0);
    const ap = await book(ctx, { contactId: c, serviceId: svc, staffId: staff, start });
    await new Promise((r) => setTimeout(r, 500));
    expect((await runOf(booked.id, c)).appointmentId).toBe(ap.id);
    await tick(); const s = (await sendsOf((await runOf(booked.id, c)).id))[0];
    expect(s.status).toBe('pending_approval'); expect(s.body).toMatch(/Booked: .* with Dr H/);
    await cancel(ctx, ap.id, 'x'); await new Promise((r) => setTimeout(r, 500));
    expect((await runOf(cancelled.id, c)).appointmentId).toBe(ap.id);
    expect((await runOf(booked.id, c)).appointmentId).toBe(ap.id);
    await setAutomationStatus(owner(), booked.id, 'archive'); await setAutomationStatus(owner(), cancelled.id, 'archive');
  });
});

describe('unsubscribe link', () => {
  it('is signed per contact and organization, asks before acting, and a one-click POST unsubscribes', async () => {
    const c = await mkContact('us1'); const url = new URL(unsubUrl(ORG, c));
    const o = url.searchParams.get('o')!, cc = url.searchParams.get('c')!, t = url.searchParams.get('t')!;
    expect(verifyUnsub(ORG, c, t)).toBe(true); expect(verifyUnsub(OTHER, c, t)).toBe(false); expect(verifyUnsub(ORG, 'someone-else', t)).toBe(false);
    const req = (m: string, tok = t) => new NextRequest(`http://localhost/api/unsubscribe/crm?o=${o}&c=${cc}&t=${tok}`, { method: m });
    expect((await unsubGet(req('GET'))).status).toBe(200);
    expect((await prisma.crmContact.findUniqueOrThrow({ where: { id: c } })).emailOptOutAt).toBeNull(); // GET alone never unsubscribes
    expect((await unsubPost(req('POST', 'bad'))).status).toBe(400);
    expect((await unsubGet(req('GET', 'bad'))).status).toBe(400);
    expect((await unsubPost(req('POST'))).status).toBe(200);
    expect((await prisma.crmContact.findUniqueOrThrow({ where: { id: c } })).emailOptOutAt).not.toBeNull();
    expect(await prisma.crmInteraction.count({ where: { contactId: c, kind: 'optout' } })).toBe(1);
  });
});
