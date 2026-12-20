/** The overview's SQL against a real MySQL (disposable, local). */
import { describe, it, expect, afterAll } from 'vitest';
import { prisma } from '@/lib/prisma';
import { attributeSignup } from '@/lib/growth/attribution';
import { growthOverview } from '@/lib/growth/metrics';

const NOW = new Date('2026-12-12T12:00:00Z');
const at = (day: string) => new Date(`${day}T10:00:00Z`);
const visit = (day: string, visitor: string, path: string, channel: string, isEntry = true) => ({ createdAt: at(day), day, visitor, path, channel, isEntry });

afterAll(async () => { await prisma.$disconnect(); });

describe('growth overview on MySQL', () => {
  it('counts visitors, signups, trials and paying customers from real rows', async () => {
    await prisma.growthVisit.deleteMany();
    await prisma.user.deleteMany({ where: { email: { endsWith: '@growth.test' } } });
    const before = await growthOverview(7, NOW);
    const base = before.acquisition.status === 'ok' ? before.acquisition.data : null;

    await prisma.growthVisit.createMany({ data: [
      visit('2026-11-20', 'old', '/', 'direct'),
      visit('2026-12-02', 'p', '/', 'organic'),
      visit('2026-12-10', 'a', '/blog/x', 'organic'),
      visit('2026-12-10', 'a', '/faq', 'organic', false),
      visit('2026-12-11', 'a', '/', 'direct'),
      visit('2026-12-11', 'b', '/', 'social'),
    ] });
    const user = await prisma.user.create({ data: { email: 'n@growth.test', createdAt: at('2026-12-10'), emailVerified: at('2026-12-10') } });
    const t = at('2026-12-10').getTime() - 1000;
    const cookie = { f: { c: 'organic' as const, p: '/blog/x', t }, l: { c: 'organic' as const, p: '/blog/x', t } };
    await attributeSignup(user.id, cookie);
    await attributeSignup(user.id, cookie); // a second call must not fail or duplicate
    await prisma.growthAttribution.update({ where: { userId: user.id }, data: { createdAt: at('2026-12-10') } });
    await prisma.payment.createMany({ data: [
      { userId: user.id, reference: `trial_${user.id}`, plan: 'pro', amount: 0, status: 'trial', paidAt: at('2026-12-10') },
      { userId: user.id, reference: `pay_${user.id}`, plan: 'pro', amount: 600, status: 'success', paidAt: at('2026-12-11') },
    ] });

    const o = await growthOverview(7, NOW);
    if (o.traffic.status !== 'ok' || o.acquisition.status !== 'ok' || o.attribution.status !== 'ok') throw new Error(JSON.stringify(o));
    const tr = o.traffic.data;
    expect(tr.current).toEqual({ visitors: 3, views: 4 }); // "a" counts once per day
    expect(tr.previous).toEqual({ visitors: 1, views: 1 });
    expect(Object.fromEntries(tr.byChannel.map((c) => [c.channel, c.visitors]))).toMatchObject({ organic: 1, social: 1, direct: 1 });
    expect(tr.daily.find((d) => d.day === '2026-12-10')).toEqual({ day: '2026-12-10', visitors: 1, organic: 1 });
    expect(tr.daily).toHaveLength(7);
    expect(tr.landingPages.find((p) => p.path === '/blog/x')).toEqual({ path: '/blog/x', visitors: 1, signups: 1 });
    expect(tr.landingPages.some((p) => p.path === '/faq')).toBe(false);
    const a = o.acquisition.data;
    expect([a.signups - base!.signups, a.trials - base!.trials, a.newPayingCustomers - base!.newPayingCustomers]).toEqual([1, 1, 1]);
    expect(o.attribution.data.byChannel.find((c) => c.channel === 'organic')).toMatchObject({ firstTouch: 1, lastTouch: 1, paying: 1 });
    expect(o.search.status).toBe('not_configured');

    await prisma.user.delete({ where: { id: user.id } });
    expect(await prisma.growthAttribution.count({ where: { userId: user.id } })).toBe(0); // deleted with the account
  });
});
