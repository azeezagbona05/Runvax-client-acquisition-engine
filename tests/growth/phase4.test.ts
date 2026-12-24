import { describe, it, expect, vi } from 'vitest';
import { NextRequest } from 'next/server';

const session = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('next-auth', () => ({ getServerSession: session.get }));
vi.mock('@/lib/auth', () => ({ authOptions: {} }));

import { findBrands, perPrompt, robotsAllows, shareOfVoice } from '@/lib/growth/aiShared';
import { costPer, tag, utmUrl, UTM_DEFAULTS, CAMPAIGN_CHANNELS } from '@/lib/growth/campaignShared';
import { channelOf } from '@/lib/growth/sources';
import { pageLinksTo } from '@/lib/growth/links';
import { networkOf, postLength } from '@/lib/growth/social';
import { insights } from '@/lib/growth/conversionShared';
import { DEFAULT_SETTINGS, isDue, sanitiseSettings } from '@/lib/growth/automationShared';
import * as visibility from '@/app/api/growth/visibility/route';
import * as links from '@/app/api/growth/links/route';
import * as social from '@/app/api/growth/social/route';
import * as campaigns from '@/app/api/growth/campaigns/route';
import * as conversion from '@/app/api/growth/conversion/route';
import * as automations from '@/app/api/growth/automations/route';
import { GET as cron } from '@/app/api/cron/growth-automations/route';

describe('access', () => {
  it('every Phase 4 route refuses signed-out and non-admin callers', async () => {
    const handlers = [visibility, links, social, campaigns, conversion, automations].flatMap((m) => Object.entries(m).filter(([k]) => k === 'GET' || k === 'POST'));
    expect(handlers.length).toBe(11);
    for (const [method, h] of handlers) {
      const call = () => (h as (r: NextRequest) => Promise<Response>)(new NextRequest('http://localhost/api/growth/x', method === 'POST' ? { method, body: '{}' } : undefined));
      session.get.mockResolvedValue(null); expect((await call()).status).toBe(401);
      session.get.mockResolvedValue({ user: { id: 'u', email: 'someone@example.test' } }); expect((await call()).status).toBe(403);
    }
  });
  it('the cron route needs the secret, and refuses when none is set', async () => {
    delete process.env.CRON_SECRET;
    const call = (auth?: string) => cron(new NextRequest('http://localhost/api/cron/growth-automations', { headers: auth ? { authorization: auth } : {} }));
    expect((await call('Bearer undefined')).status).toBe(401);
    process.env.CRON_SECRET = 's';
    expect((await call('Bearer wrong')).status).toBe(401);
    delete process.env.CRON_SECRET;
  });
});

describe('AI visibility', () => {
  it('finds brand names as whole words, in order of appearance', () => {
    expect(findBrands('Try Apollo.io or Clay, then runvax.')).toEqual(['Apollo', 'Clay', 'RUNVAX']);
    expect(findBrands('A clayey hunterland with no brands')).toEqual([]);
  });
  it('reports share of answers and per-question history', () => {
    const rows = [
      { prompt: 'q', model: 'm', mentioned: true, brands: ['RUNVAX', 'Clay'], createdAt: '2026-12-02' },
      { prompt: 'q', model: 'm', mentioned: false, brands: ['Clay'], createdAt: '2026-12-09' },
    ];
    expect(shareOfVoice(rows)).toMatchObject({ total: 2, mentionRate: 0.5, brands: [{ brand: 'Clay', answers: 2, share: 1 }, { brand: 'RUNVAX', answers: 1, share: 0.5 }] });
    expect(perPrompt(rows, ['q', 'z'])[0]).toMatchObject({ checks: 2, mentionedOf: 1, of: 2, latest: rows[1] });
    expect(perPrompt(rows, ['q', 'z'])[1]).toMatchObject({ checks: 0, latest: null });
    expect(shareOfVoice([]).mentionRate).toBeNull();
  });
  it('reads robots.txt groups the way crawlers do', () => {
    const robots = 'User-agent: GPTBot\nUser-agent: ClaudeBot\nAllow: /\nDisallow: /admin\n\nUser-agent: CCBot\nDisallow: /\n\nUser-agent: *\nDisallow: /private';
    expect(robotsAllows(robots, 'ClaudeBot', '/')).toBe(true);
    expect(robotsAllows(robots, 'ClaudeBot', '/admin/x')).toBe(false);
    expect(robotsAllows(robots, 'CCBot', '/')).toBe(false);
    expect(robotsAllows(robots, 'PerplexityBot', '/')).toBe(true);
    expect(robotsAllows(robots, 'PerplexityBot', '/private')).toBe(false);
    expect(robotsAllows('', 'GPTBot', '/')).toBe(true);
  });
});

describe('campaigns', () => {
  it('builds tagged links only to our own site', () => {
    const u = new URL(utmUrl('https://runvax.com', '//evil.com/x', { source: 'x', medium: 'social', campaign: 'c' }));
    expect(u.hostname).toBe('runvax.com'); expect(u.searchParams.get('utm_campaign')).toBe('c');
    expect(tag(' Spring Launch 2027! ')).toBe('spring-launch-2027');
  });
  it('tags every channel so visitor tracking files it correctly', () => {
    const expected = { linkedin: 'social', x: 'social', facebook: 'social', instagram: 'social', whatsapp: 'social', email: 'email', paid: 'paid', partner: 'referral', other: 'referral' };
    for (const c of CAMPAIGN_CHANNELS) expect(channelOf('', UTM_DEFAULTS[c], 'runvax.com')).toBe(expected[c]);
  });
  it('states no cost per customer without both spend and customers', () => {
    expect(costPer(0, 5)).toBeNull(); expect(costPer(100, 0)).toBeNull(); expect(costPer(1000, 3)).toBe(333);
  });
});

describe('links and social', () => {
  it('finds a link to our site and whether it passes value', () => {
    expect(pageLinksTo('<a href="https://www.runvax.com/blog">x</a>', 'runvax.com')).toEqual({ found: true, follow: true });
    expect(pageLinksTo('<a rel="nofollow" href="//runvax.com">x</a>', 'runvax.com')).toEqual({ found: true, follow: false });
    expect(pageLinksTo('<a href="https://notrunvax.com">x</a> runvax.com <a href="/runvax.com">y</a>', 'runvax.com')).toEqual({ found: false, follow: false });
  });
  it('names networks and counts X links as 23 characters', () => {
    expect(networkOf('l.facebook.com', null)).toBe('Facebook'); expect(networkOf('t.co', null)).toBe('X');
    expect(networkOf(null, 'x')).toBe('X'); expect(networkOf('lnkd.in', null)).toBe('LinkedIn');
    expect(postLength('x', 'a'.repeat(10), 'https://runvax.com/' + 'z'.repeat(200))).toBe(34);
  });
});

describe('conversion insights', () => {
  const quiet = { visitors: 10, signupPage: 0, accounts: 2, verified: 0, activated: 0, paying: 0 };
  it('says nothing on too little data', () => expect(insights(quiet, [{ path: '/', visitors: 10, reached: 0, accounts: 0 }])).toEqual([]));
  it('names the steps that leak, with numbers', () => {
    const out = insights({ visitors: 1000, signupPage: 10, accounts: 20, verified: 5, activated: 4, paying: 0 }, [{ path: '/faq', visitors: 80, reached: 0, accounts: 0 }]);
    expect(out).toHaveLength(4);
    expect(out[0]).toContain('10 of 1000'); expect(out.at(-1)).toContain('/faq');
  });
});

describe('automation settings', () => {
  it('starts off, keeps only known keys and sensible budgets', () => {
    expect(Object.values(DEFAULT_SETTINGS.enabled)).toEqual([false, false, false]);
    const s = sanitiseSettings({ enabled: { site_health: true, nonsense: true, ai_visibility: 'yes' }, monthlyAiCalls: 99999 });
    expect(s).toEqual({ enabled: { ai_visibility: false, site_health: true, competitor_watch: false }, monthlyAiCalls: 200 });
  });
  it('is due weekly, without drifting a day late on a daily cron', () => {
    const now = new Date('2026-12-24T08:00:00Z');
    expect(isDue(null, 7, now)).toBe(true);
    expect(isDue(new Date('2026-12-17T08:05:00Z'), 7, now)).toBe(true);
    expect(isDue(new Date('2026-12-18T08:00:00Z'), 7, now)).toBe(false);
  });
});
