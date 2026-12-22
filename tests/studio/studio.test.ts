import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { briefFromPrompt, planCampaign, rulesPlan } from '@/lib/studio/generate';
import { LIMITS } from '@/lib/studio/types';
import { sanitizeAdContent, sanitizeBrief, unsupportedClaim, missingFromBrief } from '@/lib/studio/sanitize';

const PROMPT = "I want to promote my dental clinic's teeth whitening service in Lagos. My target customers are adults who want brighter teeth. I want to generate appointment enquiries.";

describe('briefFromPrompt', () => {
  it('reads offer, place, audience and objective from the example request', () => {
    const b = briefFromPrompt(PROMPT);
    expect(b.offer.toLowerCase()).toContain('teeth whitening');
    expect(b.location).toBe('Lagos');
    expect(b.audience).toBe('adults who want brighter teeth');
    expect(b.objective).toBe('appointments');
  });
  it('leaves unknowns empty and asks for them rather than guessing', () => {
    const b = briefFromPrompt('Help me get more customers for what I sell');
    expect(b.location).toBe(''); expect(b.audience).toBe('');
    expect(missingFromBrief(b).length).toBeGreaterThan(0);
  });
});

describe('claim filter', () => {
  it('flags prices, awards, guarantees and numbers the user never gave', () => {
    for (const s of ['Only ₦5,000 this week', 'Award-winning clinic', '100% guaranteed results', 'Trusted by thousands of patients', '20% off', 'Over 10 years of experience'])
      expect(unsupportedClaim(s, PROMPT), s).toBe(true);
  });
  it('allows a claim the user supplied themselves', () => {
    expect(unsupportedClaim('Free consultation included', 'We offer a free consultation')).toBe(false);
    expect(unsupportedClaim('Brighter teeth in Lagos', PROMPT)).toBe(false);
  });
  it('drops flagged lines, enforces Google/Meta limits and strips markup', () => {
    const { content, dropped } = sanitizeAdContent({
      headlines: ['Brighter teeth', 'Award-winning whitening <b>now</b>'], primaryText: ['Book a whitening visit.'],
      platforms: { google: { variants: [{ headline: 'x'.repeat(31), description: 'ok' }, { headline: 'Teeth whitening', description: 'Book today' }] }, meta: { variants: [{ headline: 'y'.repeat(41), primaryText: 'a' }] } },
    }, PROMPT);
    expect(content.headlines).toEqual(['Brighter teeth']);
    expect(dropped).toBe(1);
    expect(content.platforms.google?.variants).toHaveLength(1);
    expect(content.platforms.meta).toBeUndefined();
  });
  it('limits match what the platforms publish; Meta is a recommendation, so a slightly long headline is kept and a clearly long one is dropped', () => {
    expect(LIMITS).toMatchObject({ googleHeadline: 30, googleDescription: 90, metaHeadline: 27, metaHeadlineMax: 40, tiktokCaption: 100 });
    const { content } = sanitizeAdContent({ platforms: { meta: { variants: [{ headline: 'Teeth whitening in Lagos now', primaryText: 'a' }, { headline: 'y'.repeat(41), primaryText: 'b' }] } } }, PROMPT);
    expect(content.platforms.meta?.variants.map((v) => v.primaryText)).toEqual(['a']);
  });
});

describe('plans', () => {
  it('rules plan invents no prices, awards or testimonials and publishes nothing', () => {
    const plan = rulesPlan(briefFromPrompt(PROMPT));
    const all = JSON.stringify(plan);
    expect(unsupportedClaim(all, PROMPT)).toBe(false);
    expect(all).not.toMatch(/published|testimonial/i);
    expect(plan.source).toBe('rules');
    for (const v of plan.adContent.platforms.google!.variants) { expect(v.headline.length).toBeLessThanOrEqual(30); expect(v.description.length).toBeLessThanOrEqual(90); }
  });
  it('uses the AI answer, but the user\'s own words win and invented claims are removed', async () => {
    const ask = async () => JSON.stringify({
      brief: { business: 'Smile Co', offer: 'invented offer', objective: 'sales', location: 'Abuja', audience: 'x' },
      strategy: { name: 'Whitening Lagos', valueProposition: 'Brighter teeth', cta: 'Book now', channels: [{ channel: 'meta', why: 'local' }, { channel: 'bogus', why: 'x' }] },
      adContent: { headlines: ['Brighter teeth', 'Only $99 today'], primaryText: ['Book a visit'] },
    });
    const p = await planCampaign(PROMPT, { ask });
    expect(p.source).toBe('ai');
    expect(p.brief.location).toBe('Lagos'); expect(p.brief.objective).toBe('appointments'); expect(p.brief.business).toBe('Smile Co');
    expect(p.strategy.channels).toEqual([{ channel: 'meta', why: 'local' }]);
    expect(p.adContent.headlines).toEqual(['Brighter teeth']);
    expect(p.notice).toMatch(/removed/);
  });
  it('falls back to the built-in planner on bad output, or when AI is off', async () => {
    expect((await planCampaign(PROMPT, { ask: async () => 'not json' })).source).toBe('rules');
    expect((await planCampaign(PROMPT, { ask: async () => { throw new Error('down'); } })).source).toBe('rules');
    expect((await planCampaign(PROMPT, { useAi: false })).notice).toMatch(/allowance/);
  });
  it('sanitizeBrief clamps unknown objectives', () => { expect(sanitizeBrief({ objective: 'world-domination' }).objective).toBe('enquiries'); });
});

describe('migration 32_campaign_studio', () => {
  const up = readFileSync('prisma/migrations/32_campaign_studio/migration.sql', 'utf8');
  const down = readFileSync('prisma/migrations/32_campaign_studio/down.sql', 'utf8');
  it('only creates CampaignStudio, org-scoped with cascade, and drops nothing', () => {
    expect(Array.from(up.matchAll(/CREATE TABLE `(\w+)`/g)).map((m) => m[1])).toEqual(['CampaignStudio']);
    expect(up).toContain('REFERENCES `Organization`(`id`) ON DELETE CASCADE');
    expect(up).not.toMatch(/DROP |TRUNCATE|DELETE FROM|UPDATE `/i);
    expect(Array.from(down.matchAll(/DROP TABLE IF EXISTS `(\w+)`/g)).map((m) => m[1])).toEqual(['CampaignStudio']);
  });
});

describe('campaign name capitalisation', () => {
  it('does not capitalise the letter after an apostrophe', () => {
    const b = briefFromPrompt("I want to promote my dental clinic's teeth whitening service in Lagos.");
    const all = JSON.stringify(rulesPlan(b));
    expect(all).toContain("Clinic's");
    expect(all).not.toContain("Clinic'S");
  });
});
