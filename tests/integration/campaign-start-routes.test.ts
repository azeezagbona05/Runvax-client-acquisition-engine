/** Creating and starting an email campaign through the real page routes: what is refused, with which words and codes. */
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
const st = vi.hoisted(() => ({ uid: '', allowed: true, box: true }));
const signed = vi.hoisted(() => async () => ({ ok: true, userId: st.uid }));
vi.mock('@/lib/requireUser', () => ({ requireVerifiedUser: signed, requireUser: signed }));
vi.mock('@/lib/usage', async (o) => ({ ...(await o<object>()), requireFeature: async () => ({ ok: st.allowed }) }));
vi.mock('@/lib/org/sender', async (o) => ({ ...(await o<object>()), mailboxForCampaign: async () => (st.box ? { fromAddress: 'a@x.test', sender: {} } : null) }));
import { prisma } from '@/lib/prisma';
import * as all from '@/app/api/outreach-campaigns/route';
import * as one from '@/app/api/outreach-campaigns/[id]/route';

const run = Math.random().toString(36).slice(2, 8), req = (method: string, b: object) => new NextRequest('http://x/x', { method, body: JSON.stringify(b), headers: { 'content-type': 'application/json' } });
const make = async (b: object) => { const r = await all.POST(req('POST', b)); return { status: r.status, body: await r.json() }; };
const start = async (id: string) => { const r = await one.PATCH(req('PATCH', { action: 'run' }), { params: { id } }); return { status: r.status, body: await r.json() }; };
beforeAll(async () => { st.uid = (await prisma.user.create({ data: { email: `start-${run}@x.test`, name: 'S', emailVerified: new Date(), plan: 'pro' } })).id; });

describe('creating', () => {
  it('saves a draft from plain fields or from a built plan, with the same defaults', async () => {
    const a = await make({ name: 'Plain', subject: 'Hi', body: 'Hello {{name}}' }); expect(a.status).toBe(201); expect(await prisma.outreachCampaign.findUnique({ where: { id: a.body.id } })).toMatchObject({ status: 'draft', startedAt: null, dailyCap: 30, maxFollowUps: 1, followUpAfterDays: 3, senderKind: 'personal', automation: null });
    const b = await make({ automation: { name: 'Built', dailyCap: 15, emails: [{ subject: 'A', body: 'B' }, { subject: 'C', body: 'D', waitDays: 4 }] }, leads: [{ email: 'one@lead.test' }] }); expect(b.status).toBe(201); expect(await prisma.outreachCampaign.findUnique({ where: { id: b.body.id }, include: { _count: { select: { leads: true } } } })).toMatchObject({ name: 'Built', subject: 'A', dailyCap: 15, maxFollowUps: 1, followUpAfterDays: 4, _count: { leads: 1 } });
  });
  it('refuses what it always refused', async () => {
    expect(await make({ subject: 'Hi', body: 'x' })).toEqual({ status: 400, body: { error: 'Give the campaign a name.' } }); expect(await make({ automation: {} })).toEqual({ status: 400, body: { error: 'The automation has no usable email.' } }); expect((await make({ name: 'a', subject: 'b', body: 'c', senderKind: 'boss' })).status).toBe(400); expect((await make({ name: 'a', subject: 'b', body: 'c', senderKind: 'org' })).status).toBeGreaterThanOrEqual(400);
  });
});
describe('starting', () => {
  it('needs a plan with sending, then a mailbox, then someone to send to', async () => {
    const { id } = (await make({ name: 'Go', subject: 'Hi', body: 'x', leads: [{ email: 'two@lead.test' }] })).body, status = async () => (await prisma.outreachCampaign.findUniqueOrThrow({ where: { id } })).status;
    st.allowed = false; const locked = await start(id); expect(locked.status).toBe(403); expect(locked.body).toMatchObject({ code: 'SENDING_LOCKED' }); expect(locked.body.error).toMatch(/^Sending campaigns is part of Professional\./); st.allowed = true;
    st.box = false; expect(await start(id)).toEqual({ status: 400, body: { error: 'Connect your own email in Settings → Email first. Campaigns send from your mailbox so replies reach you.', code: 'NO_MAILBOX' } }); st.box = true; expect(await status()).toBe('draft');
    await prisma.outreachLead.updateMany({ where: { campaignId: id }, data: { status: 'skipped' } }); expect(await start(id)).toEqual({ status: 400, body: { error: 'There is nobody left to send to. Upload some leads first.' } }); await prisma.outreachLead.updateMany({ where: { campaignId: id }, data: { status: 'queued' } });
    expect((await start(id)).status).toBe(200); expect(await status()).toBe('running');
  });
  it('stops at fifty campaigns', async () => {
    await prisma.outreachCampaign.createMany({ data: Array.from({ length: 50 }, (_, i) => ({ userId: st.uid, name: `n${i}`, subject: 's', body: 'b' })) }); expect(await make({ name: 'a', subject: 'b', body: 'c' })).toEqual({ status: 400, body: { error: 'You have 50 campaigns already. Delete an old one first.' } });
  });
});
