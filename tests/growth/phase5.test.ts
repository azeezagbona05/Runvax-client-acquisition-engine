import { describe, it, expect, vi } from 'vitest';
import { NextRequest } from 'next/server';

const session = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('next-auth', () => ({ getServerSession: session.get }));
vi.mock('@/lib/auth', () => ({ authOptions: {} }));

import { addMoney, csvCell, formatMoney, stageOf, toCsv } from '@/lib/growth/revenueShared';
import { measure, suggest, verdict } from '@/lib/growth/actionShared';
import { netAmount } from '@/lib/growth/leads';
import { reportMarkdown } from '@/lib/growth/reportShared';
import type { Report } from '@/lib/growth/report';
import * as leads from '@/app/api/growth/leads/route';
import * as reports from '@/app/api/growth/reports/route';

describe('access', () => {
  it('leads, export and reports refuse signed-out and non-admin callers', async () => {
    const calls = [
      () => leads.GET(new NextRequest('http://localhost/api/growth/leads')),
      () => leads.GET(new NextRequest('http://localhost/api/growth/leads?format=csv')),
      () => reports.GET(new NextRequest('http://localhost/api/growth/reports')),
      () => reports.POST(new NextRequest('http://localhost/api/growth/reports', { method: 'POST', body: '{}' })),
    ];
    for (const call of calls) {
      session.get.mockResolvedValue(null); expect((await call()).status).toBe(401);
      session.get.mockResolvedValue({ user: { id: 'u', email: 'someone@example.test' } }); expect((await call()).status).toBe(403);
    }
  });
});

describe('money', () => {
  it('never adds currencies together and marks unknown ones', () => {
    const m = addMoney(addMoney(addMoney({}, 'USD', 900), 'NGN', 100000), null, 50);
    expect(m).toEqual({ USD: 900, NGN: 100000, unrecorded: 50 });
    expect(formatMoney({ USD: 1900 })).toBe('$19.00');
    expect(formatMoney({ unrecorded: 500 })).toContain('currency not recorded');
    expect(formatMoney({})).toBe('–');
  });
  it('takes processed refunds off, and a refund with no amount as a full one', () => {
    const p = { amount: 1000, currency: 'USD', status: 'success', paidAt: new Date() };
    expect(netAmount({ ...p, refunds: [{ amount: 300 }] })).toBe(700);
    expect(netAmount({ ...p, refunds: [{ amount: null }] })).toBe(0);
    expect(netAmount({ ...p, refunds: [{ amount: 900 }, { amount: 900 }] })).toBe(0);
  });
});

describe('export', () => {
  it('neutralises spreadsheet formulas and quotes separators', () => {
    expect(csvCell('=HYPERLINK("x")')).toBe(`"'=HYPERLINK(""x"")"`);
    for (const bad of ['+1', '-1', '@x', '\tx']) expect(csvCell(bad).startsWith("'")).toBe(true);
    expect(toCsv(['a', 'b'], [['x,y', null]])).toBe('a,b\r\n"x,y",\r\n');
  });
  it('writes a report that keeps table rows intact', () => {
    const r: Report = { days: 7, from: 'a', to: 'b', headline: [{ label: 'x|y', now: '1', before: null }], channels: [], landing: [], insights: ['fix'], published: [], automation: [], missing: ['Google Search Console is not connected.'] };
    const md = reportMarkdown(r);
    expect(md).toContain('| x\\|y | 1 | – |'); expect(md).toContain('## Not included'); expect(md).not.toContain('## Channels');
  });
});

describe('stages and recommendations', () => {
  it('reports the furthest step reached', () => {
    expect(stageOf({ verified: true, used: true, trial: true, paid: true })).toBe('paid');
    expect(stageOf({ verified: true, used: false, trial: false, paid: false })).toBe('verified');
    expect(stageOf({ verified: false, used: false, trial: false, paid: false })).toBe('signed_up');
  });
  const f = { visitors: 1000, signupPage: 10, accounts: 20, verified: 5, activated: 4, paying: 0 };
  const pages = [{ path: '/faq', visitors: 100, reached: 0, accounts: 0 }];
  it('only suggests what it can measure, with today’s value', () => {
    const s = suggest(f, pages);
    expect(s.map((x) => x.metric)).toEqual(['signup_page_rate', 'verification_rate', 'activation_rate', 'paid_rate', 'page_signup_rate:/faq']);
    expect(s[1].baseline).toBe(0.25);
    expect(suggest({ visitors: 3, signupPage: 0, accounts: 1, verified: 0, activated: 0, paying: 0 }, [])).toEqual([]);
    expect(measure('page_signup_rate:/gone', f, pages)).toBeNull();
  });
  it('waits before judging an action', () => {
    const today = new Date('2026-12-24T00:00:00Z');
    expect(verdict(0.2, 0.4, null, today)).toBe('Not done yet');
    expect(verdict(0.2, 0.4, new Date('2026-12-14T00:00:00Z'), today)).toBe('Measuring: 18 days left');
    const long = new Date('2026-11-01T00:00:00Z');
    expect(verdict(0.2, 0.4, long, today)).toBe('Improved');
    expect(verdict(0.4, 0.2, long, today)).toBe('Got worse');
    expect(verdict(0.2, 0.201, long, today)).toBe('No clear change');
    expect(verdict(null, 0.2, long, today)).toBe('Not enough data');
  });
});
