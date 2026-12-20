import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { costPer, parseRange, parseSpend, rate, since, sourceRows, utmRows } from '@/lib/studio/results/calc';

const blank = { utmSource: null, utmMedium: null, utmCampaign: null, utmContent: null, utmTerm: null, referrerHost: null };

describe('results arithmetic', () => {
  it('ratios are null when they cannot be honestly worked out', () => {
    expect(rate(1, 4)).toBe(0.25); expect(rate(0, 0)).toBeNull(); expect(rate(5, 4)).toBeNull();
    expect(costPer(null, 3)).toBeNull(); expect(costPer(100, 0)).toBeNull(); expect(costPer(0, 3)).toBeNull(); expect(costPer(100, 3)).toBe(33.33);
  });
  it('ranges are UTC days including today', () => {
    const now = new Date('2026-12-19T15:30:00Z');
    expect(since('7', now)!.toISOString()).toBe('2026-12-13T00:00:00.000Z'); expect(since('all', now)).toBeNull();
    expect(parseRange('5')).toBe('30'); expect(parseRange(null)).toBe('30'); expect(parseRange('all')).toBe('all');
  });
  it('spend needs a plain number and a currency; empty clears it', () => {
    expect(parseSpend({ amount: '25,000', currency: 'ngn' })).toEqual({ amount: 25000, currency: 'NGN' });
    expect(parseSpend({ amount: '' })).toEqual({ amount: null, currency: null });
    for (const bad of [{ amount: '-5', currency: 'NGN' }, { amount: 'abc', currency: 'NGN' }, { amount: '1e9', currency: 'NGN' }, { amount: '5', currency: '' }, { amount: '1.234', currency: 'USD' }]) expect(parseSpend(bad)).toHaveProperty('error');
  });
  it('sources prefer utm_source, then referrer, then an honest "unknown"', () => {
    const rows = sourceRows([{ utmSource: 'facebook', referrerHost: 'l.facebook.com', views: 5, visitors: 4 }, { utmSource: null, referrerHost: 'google.com', views: 2, visitors: 2 }], [{ utmSource: 'facebook', referrerHost: null }, { utmSource: null, referrerHost: null }]);
    expect(rows.map((r) => [r.source, r.views, r.enquiries])).toEqual([['facebook', 5, 1], ['Direct or unknown', 0, 1], ['google.com', 2, 0]]);
  });
  it('utm rows group identical tags and skip untagged enquiries', () => {
    expect(utmRows([{ ...blank, utmSource: 'a' }, { ...blank, utmSource: 'a' }, blank])).toEqual([{ source: 'a', medium: '', campaign: '', content: '', term: '', enquiries: 2 }]);
  });
});

describe('migration 38_campaign_spend', () => {
  const up = readFileSync('prisma/migrations/38_campaign_spend/migration.sql', 'utf8');
  it('only adds three nullable columns', () => {
    expect(up).toMatch(/ALTER TABLE `CampaignStudio` ADD COLUMN/); expect(up.match(/ADD COLUMN/g)).toHaveLength(3);
    expect(up).not.toMatch(/DROP |NOT NULL|UPDATE `|DELETE|TRUNCATE|CREATE TABLE/i);
  });
});
