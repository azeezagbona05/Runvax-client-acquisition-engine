import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { parseTracking, resolveTracking, hasVendors } from '@/lib/studio/tracking/config';
import { vendorCalls } from '@/lib/studio/tracking/vendors';
import { BROWSER_KINDS, EVENT_KINDS } from '@/lib/studio/tracking/events';

const ALL = { metaPixelId: '123456789012345', ga4Id: 'G-AB12CD34EF', gadsId: 'AW-1234567890', gadsLeadLabel: 'leadLabel_1', gadsContactLabel: 'contactLbl1', tiktokPixelId: 'C4ABCDEF1234567890', linkedinPartnerId: '1234567', linkedinConversionId: '7654321' };

describe('tracking IDs', () => {
  it('accepts well formed IDs and normalises case', () => {
    const r = parseTracking({ ...ALL, ga4Id: ' g-ab12cd34ef ' });
    expect(r.errors).toEqual({}); expect(r.values.ga4Id).toBe('G-AB12CD34EF');
  });
  it('refuses script, markup, URLs and anything off-pattern', () => {
    for (const bad of ['<script>alert(1)</script>', "123'); alert(1);//", 'https://evil.test/x.js', '12345', 'G-AB12 onload=x', '123456789012345;']) {
      const r = parseTracking({ metaPixelId: bad, ga4Id: bad, gadsId: bad, tiktokPixelId: bad, linkedinPartnerId: bad, gadsLeadLabel: `${bad}<` });
      expect(Object.keys(r.errors).length, bad).toBeGreaterThanOrEqual(5);
      expect(r.values.metaPixelId).toBeNull();
    }
  });
  it('campaign values win only where filled; consent defaults to asking', () => {
    const t = resolveTracking({ metaPixelId: '111111111111', ga4Id: 'G-ORGORGORG', consentMode: 'off' }, { metaPixelId: '222222222222', ga4Id: null });
    expect(t).toMatchObject({ metaPixelId: '222222222222', ga4Id: 'G-ORGORGORG', consentMode: 'off' });
    expect(resolveTracking(null, null)).toEqual({ consentMode: 'ask' });
    expect(resolveTracking({ consentMode: 'off' }, { consentMode: 'ask' }).consentMode).toBe('ask');
    expect(hasVendors(resolveTracking(null, null))).toBe(false);
  });
  it('a bad value already in the database is not passed to the page', () => {
    expect(resolveTracking({ metaPixelId: '"><script>' }, null).metaPixelId).toBeUndefined();
  });
});

describe('event to pixel mapping', () => {
  const t = resolveTracking(ALL, null);
  const of = (k: (typeof EVENT_KINDS)[number]) => vendorCalls(t, k, 'evt-1');
  it('a submission is a lead everywhere, with the same id for de-duplication', () => {
    const c = of('form_submitted');
    expect(c.map((x) => x.vendor).sort()).toEqual(['ga4', 'gads', 'linkedin', 'meta', 'tiktok']);
    expect(c.find((x) => x.vendor === 'meta')!.args).toEqual(['trackSingle', ALL.metaPixelId, 'Lead', {}, { eventID: 'evt-1' }]);
    expect(c.find((x) => x.vendor === 'gads')!.args[2]).toMatchObject({ send_to: 'AW-1234567890/leadLabel_1', transaction_id: 'evt-1' });
  });
  it('clicks are contacts, not leads; a page view is never a lead', () => {
    for (const k of ['whatsapp_clicked', 'phone_clicked', 'email_clicked'] as const) expect(JSON.stringify(of(k))).not.toMatch(/"Lead"|generate_lead|SubmitForm/);
    expect(JSON.stringify(of('page_viewed'))).not.toMatch(/Lead|Conversion|conversion/);
  });
  it('requested is Schedule; confirmed sends nothing from a page', () => {
    expect(of('appointment_requested').find((x) => x.vendor === 'meta')!.args[2]).toBe('Schedule');
    expect(of('appointment_confirmed')).toEqual([]);
  });
  it('nothing configured means nothing sent', () => { expect(vendorCalls(resolveTracking(null, null), 'form_submitted', 'e')).toEqual([]); });
  it('a browser can never report a submission or an appointment', () => {
    for (const k of ['form_submitted', 'appointment_requested', 'appointment_confirmed']) expect(BROWSER_KINDS).not.toContain(k);
  });
});

describe('migration 37_campaign_tracking', () => {
  const up = readFileSync('prisma/migrations/37_campaign_tracking/migration.sql', 'utf8'), down = readFileSync('prisma/migrations/37_campaign_tracking/down.sql', 'utf8');
  it('only creates two tables, cascades, has the idempotency key, and drops nothing', () => {
    expect(Array.from(up.matchAll(/CREATE TABLE `(\w+)`/g)).map((m) => m[1])).toEqual(['CampaignTracking', 'CampaignEvent']);
    expect(up).toContain('`CampaignEvent_pageId_eventId_key`(`pageId`, `eventId`)');
    expect(up).not.toMatch(/DROP |TRUNCATE|DELETE FROM|UPDATE `/i);
    expect(Array.from(down.matchAll(/DROP TABLE IF EXISTS `(\w+)`/g)).map((m) => m[1])).toEqual(['CampaignEvent', 'CampaignTracking']);
  });
});
