/** Organic Traffic's SQL against a real MySQL (disposable, local). */
import { describe, it, expect, afterAll } from 'vitest';
import { prisma } from '@/lib/prisma';
import { organicTraffic } from '@/lib/growth/organic';

const NOW = new Date('2026-12-12T12:00:00Z');
const at = (day: string) => new Date(`${day}T10:00:00Z`);
const visit = (day: string, visitor: string, path: string, channel: string, referrerHost: string | null, isEntry = true) => ({ createdAt: at(day), day, visitor, path, channel, isEntry, referrerHost });
afterAll(async () => { await prisma.$disconnect(); });

describe('organic traffic on MySQL', () => {
  it('counts organic and AI visitors, engines, landings, and what they became', async () => {
    await prisma.growthVisit.deleteMany();
    await prisma.user.deleteMany({ where: { email: { endsWith: '@traffic.test' } } });
    await prisma.growthVisit.createMany({ data: [
      visit('2026-11-01', 'old', '/blog/a', 'organic', 'google.com'),
      visit('2026-12-01', 'p1', '/blog/a', 'organic', 'google.com'),
      visit('2026-12-08', 'a', '/blog/a', 'organic', 'google.com'),
      visit('2026-12-08', 'a', '/faq', 'organic', 'google.com', false),
      visit('2026-12-09', 'b', '/blog/a', 'organic', 'www.bing.com'),
      visit('2026-12-09', 'c', '/', 'organic', 'google.co.uk'),
      visit('2026-12-10', 'd', '/vs-clay', 'ai', 'chatgpt.com'),
      visit('2026-12-10', 'e', '/', 'direct', null),
    ] });
    const u = await prisma.user.create({ data: { email: 'o@traffic.test', createdAt: at('2026-12-08'), emailVerified: at('2026-12-08') } });
    await prisma.growthAttribution.create({ data: { userId: u.id, firstChannel: 'organic', firstLandingPath: '/blog/a', firstAt: at('2026-12-08'), lastChannel: 'organic', lastLandingPath: '/blog/a', lastAt: at('2026-12-08'), createdAt: at('2026-12-08') } });
    await prisma.payment.create({ data: { userId: u.id, reference: `t_${u.id}`, plan: 'pro', amount: 600, status: 'success', paidAt: at('2026-12-09') } });

    const t = await organicTraffic(7, NOW);
    expect(t.organic.current.visitors).toBe(3);        // a, b, c (entries and page views are one visitor a day)
    expect(t.organic.current.views).toBe(4);
    expect(t.organic.previous?.visitors).toBe(1);       // p1 only; tracking began before the earlier window
    expect(t.ai.current.visitors).toBe(1);
    expect(t.share).toBeCloseTo(3 / 5);
    expect(t.engines).toEqual([{ name: 'Google', visitors: 2 }, { name: 'Bing', visitors: 1 }]);
    expect(t.assistants).toEqual([{ name: 'ChatGPT', visitors: 1 }]);
    expect(t.landing[0]).toMatchObject({ path: '/blog/a', organic: 2, signups: 1 });
    expect(t.pageTypes.find((p) => p.type === 'Blog')?.visitors).toBe(2);
    expect(t.funnel).toMatchObject({ visitors: 3, signups: 1, verified: 1, paying: 1 });
    expect(t.daily).toHaveLength(7);
    await prisma.growthVisit.deleteMany();
    await prisma.user.deleteMany({ where: { email: { endsWith: '@traffic.test' } } });
  });

  it('gives no comparison when tracking began inside the earlier window', async () => {
    await prisma.growthVisit.deleteMany();
    await prisma.growthVisit.create({ data: visit('2026-12-08', 'x', '/', 'organic', 'google.com') });
    const t = await organicTraffic(7, NOW);
    expect(t.organic.previous).toBeNull(); expect(t.previousShare).toBeNull();
    await prisma.growthVisit.deleteMany();
  });
});
