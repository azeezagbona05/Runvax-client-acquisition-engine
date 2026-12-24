/** Leads, revenue, export and recommendations against a real MySQL (disposable, local). */
import { describe, it, expect, afterAll, beforeAll, vi } from 'vitest';
import { NextRequest } from 'next/server';

const session = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('next-auth', () => ({ getServerSession: session.get }));
vi.mock('@/lib/auth', () => ({ authOptions: {} }));

import { prisma } from '@/lib/prisma';
import { leadList, revenueBySource } from '@/lib/growth/leads';
import { buildReport } from '@/lib/growth/report';
import * as leadsRoute from '@/app/api/growth/leads/route';
import * as reportsRoute from '@/app/api/growth/reports/route';

process.env.ADMIN_EMAILS = 'boss@example.test';
const NOW = new Date('2026-12-12T12:00:00Z');
const at = (day: string) => new Date(`${day}T10:00:00Z`);
const wipe = async () => {
  await prisma.growthAction.deleteMany(); await prisma.growthVisit.deleteMany();
  await prisma.user.deleteMany({ where: { OR: [{ email: { endsWith: '@p5.test' } }, { email: 'boss@example.test' }] } });
};
beforeAll(async () => { session.get.mockResolvedValue({ user: { id: 'u', email: 'boss@example.test', isAdmin: true } }); await wipe(); });
afterAll(async () => { await wipe(); await prisma.$disconnect(); });

describe('Phase 5 on MySQL', () => {
  it('lists new accounts with their source and counts money per currency after refunds', async () => {
    const make = async (email: string, joined: string, channel: string | null, extra: object = {}) => {
      const u = await prisma.user.create({ data: { email, createdAt: at(joined), ...extra } });
      if (channel) await prisma.growthAttribution.create({ data: { userId: u.id, firstChannel: channel, firstLandingPath: '/blog/x', firstCampaign: channel === 'social' ? 'spring' : null, firstAt: at(joined), lastChannel: 'direct', lastLandingPath: '/', lastAt: at(joined) } });
      return u;
    };
    const a = await make('a@p5.test', '2026-12-08', 'organic', { emailVerified: at('2026-12-08'), name: '=cmd' });
    const old = await make('old@p5.test', '2026-10-01', 'social');
    await make('b@p5.test', '2026-12-09', null);
    await make('boss@example.test', '2026-12-09', 'organic');
    const pay = (userId: string, ref: string, amount: number, currency: string | null, status = 'success') => prisma.payment.create({ data: { userId, reference: ref, plan: 'pro', amount, currency, status, paidAt: at('2026-12-10') } });
    const first = await pay(a.id, 'p5_1', 900, 'USD');
    await pay(old.id, 'p5_2', 500000, 'NGN');
    await pay(old.id, 'p5_3', 0, null, 'trial');
    await prisma.paymentRefund.create({ data: { paymentId: first.id, providerRefundId: 'p5_r1', amount: 200, currency: 'USD', providerStatus: 'processed' } });
    await prisma.paymentRefund.create({ data: { paymentId: first.id, providerRefundId: 'p5_r2', amount: 700, currency: 'USD', providerStatus: 'failed' } });

    const { leads } = await leadList(7, NOW);
    expect(leads.map((l) => l.email).sort()).toEqual(['a@p5.test', 'b@p5.test']); // no admin, no older account
    expect(leads.find((l) => l.email === 'a@p5.test')).toMatchObject({ stage: 'paid', firstChannel: 'organic', revenue: { USD: 700 } });

    const r = await revenueBySource(7, 'first', NOW);
    expect(r.total).toEqual({ USD: 700, NGN: 500000 });
    expect(r.customers).toBe(2);
    expect(r.byChannel.map((x) => x.key).sort()).toEqual(['organic', 'social']);
    expect(r.byCampaign).toEqual([{ key: 'spring', customers: 1, payments: 1, revenue: { NGN: 500000 } }]);
    expect((await revenueBySource(7, 'last', NOW)).byChannel).toMatchObject([{ key: 'direct', customers: 2 }]);

    const report = await buildReport(7, NOW);
    expect(report.headline.find((h) => h.label.startsWith('Money'))?.now).toContain('$7.00');
    expect(report.missing.join(' ')).toContain('Search Console');
  });

  it('exports safely and records that it did', async () => {
    const res = await leadsRoute.GET(new NextRequest('http://localhost/x?days=365&format=csv'));
    const csv = await res.text();
    expect(res.headers.get('content-type')).toContain('text/csv');
    expect(csv).toContain("'=cmd");
    expect(await prisma.adminAuditLog.count({ where: { action: 'growth_export' } })).toBeGreaterThan(0);
  });

  it('takes a suggestion on once, measures it, and ignores made-up ones', async () => {
    const now = new Date(); const day = now.toISOString().slice(0, 10);
    await prisma.growthVisit.createMany({ data: Array.from({ length: 60 }, (_, i) => ({ createdAt: new Date(now.getTime() - 3_600_000), day, visitor: `v${i}`, path: '/faq', channel: 'organic', isEntry: true })) });
    const post = (body: object) => reportsRoute.POST(new NextRequest('http://localhost/x', { method: 'POST', body: JSON.stringify(body) }));
    const body = await (await reportsRoute.GET(new NextRequest('http://localhost/x'))).json() as { suggestions: Array<{ metric: string }> };
    expect(body.suggestions.map((s) => s.metric)).toContain('signup_page_rate');
    expect((await post({ action: 'take', metric: 'invented', title: 'x' })).status).toBe(409);
    expect((await post({ action: 'take', metric: 'signup_page_rate' })).status).toBe(200);
    expect((await post({ action: 'take', metric: 'signup_page_rate' })).status).toBe(409);
    const row = (await prisma.growthAction.findFirst())!;
    expect((await post({ action: 'done', id: row.id })).status).toBe(200);
    expect((await post({ action: 'done', id: row.id })).status).toBe(409);
    const after = await (await reportsRoute.GET(new NextRequest('http://localhost/x'))).json() as { actions: Array<{ verdict: string }> };
    expect(after.actions[0].verdict).toBe('Measuring: 28 days left');
  });
});
