/** Phase 4 against a real MySQL (disposable, local). No model or network call is made. */
import { describe, it, expect, afterAll, beforeAll, vi } from 'vitest';
import { NextRequest } from 'next/server';

const session = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('next-auth', () => ({ getServerSession: session.get }));
vi.mock('@/lib/auth', () => ({ authOptions: {} }));
const ai = vi.hoisted(() => ({ run: vi.fn(async (p: string[]) => ({ calls: p.length, mentioned: 1, failed: 0 })) }));
vi.mock('@/lib/growth/aiVisibility', () => ({ ensurePrompts: async () => {}, runAiChecks: ai.run }));

import { prisma } from '@/lib/prisma';
import { runAutomation, runDue, saveSettings, aiCallsThisMonth } from '@/lib/growth/automations';
import { campaignResults } from '@/lib/growth/campaigns';
import { conversionData } from '@/lib/growth/conversion';
import { referringSites } from '@/lib/growth/links';
import { POST as linksPost } from '@/app/api/growth/links/route';
import { POST as campaignsPost } from '@/app/api/growth/campaigns/route';

process.env.ADMIN_EMAILS = 'boss@example.test';
const NOW = new Date('2026-12-12T12:00:00Z');
const at = (day: string) => new Date(`${day}T10:00:00Z`);
const post = (h: (r: NextRequest) => Promise<Response>, body: object) => h(new NextRequest('http://localhost/x', { method: 'POST', body: JSON.stringify(body) }));
const wipe = async () => {
  await prisma.growthVisit.deleteMany(); await prisma.growthRun.deleteMany(); await prisma.growthPrompt.deleteMany();
  await prisma.growthCampaign.deleteMany(); await prisma.growthLink.deleteMany(); await prisma.siteSetting.deleteMany({ where: { key: 'growth_automations' } });
  await prisma.user.deleteMany({ where: { email: { endsWith: '@p4.test' } } });
};
beforeAll(async () => { session.get.mockResolvedValue({ user: { id: 'u', email: 'boss@example.test', isAdmin: true } }); await wipe(); });
afterAll(async () => { await wipe(); await prisma.$disconnect(); });

describe('Phase 4 on MySQL', () => {
  it('credits campaigns, computes costs and finds referrers and funnel leaks', async () => {
    expect((await post(campaignsPost, { action: 'add', name: 'Spring Push', channel: 'linkedin' })).status).toBe(200);
    expect((await post(campaignsPost, { action: 'add', name: 'spring push', channel: 'x' })).status).toBe(409); // same tag
    const c = (await prisma.growthCampaign.findFirst())!;
    expect((await post(campaignsPost, { action: 'update', id: c.id, spend: '-1' })).status).toBe(400);
    expect((await post(campaignsPost, { action: 'update', id: c.id, spend: '30.50' })).status).toBe(200);
    const v = (day: string, visitor: string, path: string, extra: object = {}) => ({ createdAt: at(day), day, visitor, path, channel: 'social', isEntry: true, ...extra });
    await prisma.growthVisit.createMany({ data: [
      v('2026-12-10', 'a', '/blog/x', { utmCampaign: 'spring-push' }), v('2026-12-10', 'a', '/auth/signup', { isEntry: false }),
      v('2026-12-10', 'b', '/blog/x', { utmCampaign: 'spring-push' }),
      v('2026-12-11', 'r', '/faq', { channel: 'referral', referrerHost: 'partner.example' }),
    ] });
    const u = await prisma.user.create({ data: { email: 'c@p4.test', createdAt: at('2026-12-10') } });
    await prisma.growthAttribution.create({ data: { userId: u.id, firstChannel: 'social', firstLandingPath: '/blog/x', firstCampaign: 'spring-push', firstAt: at('2026-12-10'), lastChannel: 'social', lastLandingPath: '/blog/x', lastAt: at('2026-12-10') } });
    await prisma.payment.create({ data: { userId: u.id, reference: `p4_${u.id}`, plan: 'pro', amount: 600, status: 'success', paidAt: at('2026-12-11') } });

    expect((await campaignResults())[0]).toMatchObject({ visitors: 2, signups: 1, paying: 1, assisted: 0, costPerCustomer: 3050 });
    expect(await referringSites(7, NOW)).toEqual([{ host: 'partner.example', visitors: 1, landings: ['/faq'] }]);
    const conv = await conversionData(7, NOW);
    expect(conv.funnel).toMatchObject({ visitors: 3, signupPage: 1, accounts: 1, paying: 1 });
    expect(conv.pages.find((p) => p.path === '/blog/x')).toEqual({ path: '/blog/x', visitors: 2, reached: 1, accounts: 1 });
  });

  it('keeps the link register honest about bad input', async () => {
    expect((await post(linksPost, { action: 'add', url: 'javascript:alert(1)' })).status).toBe(400);
    expect((await post(linksPost, { action: 'add', url: 'https://a.example/p', target: '//evil' })).status).toBe(400);
    expect((await post(linksPost, { action: 'add', url: 'https://www.a.example/p', status: 'bogus' })).status).toBe(200);
    expect(await prisma.growthLink.findFirst()).toMatchObject({ domain: 'a.example', status: 'idea', target: '/' });
    expect((await post(linksPost, { action: 'remove', id: 'missing' })).status).toBe(404);
  });

  it('logs automation runs, respects the switches and stops at the AI budget', async () => {
    expect(await runDue()).toBeNull(); // everything starts off
    await prisma.growthPrompt.createMany({ data: [{ text: 'question one' }, { text: 'question two' }, { text: 'question three' }] });
    await saveSettings({ enabled: { ai_visibility: true }, monthlyAiCalls: 2 }, 'boss@example.test');
    const first = await runDue();
    expect(first).toMatchObject({ automation: 'ai_visibility', trigger: 'cron', status: 'ok', aiCalls: 2 });
    expect(ai.run.mock.calls[0][0]).toHaveLength(2); // never asks more than the budget allows
    expect(await runDue()).toBeNull(); // not due again this week
    expect(await aiCallsThisMonth()).toBe(2);
    expect((await runAutomation('ai_visibility', 'manual')).status).toBe('skipped');
    ai.run.mockRejectedValueOnce(new Error('boom'));
    await saveSettings({ monthlyAiCalls: 100 }, 'boss@example.test');
    expect(await runAutomation('ai_visibility', 'manual')).toMatchObject({ status: 'error', summary: 'boom' });
  });
});
