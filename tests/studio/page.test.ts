import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { createElement } from 'react';
import PageView, { onColor } from '@/components/studio/PageView';
import { cleanUrl, pageFromCampaign, sanitizePageContent, slugify, validSlug, visibleSections, whatsappHref } from '@/lib/studio/page/content';
import { publishProblems } from '@/lib/studio/page/store';
import { rulesPlan, briefFromPrompt } from '@/lib/studio/generate';

const PROMPT = "I want to promote my dental clinic's teeth whitening service in Lagos. My target customers are adults who want brighter teeth. I want to generate appointment enquiries.";
const first = () => { const p = rulesPlan(briefFromPrompt(PROMPT)); return pageFromCampaign(p.brief, p.strategy, p.adContent); };
const html = (c: ReturnType<typeof first>, form: 'live' | 'preview' | 'off' = 'preview', layout: 'classic' | 'split' | 'minimal' = 'classic') => renderToStaticMarkup(createElement(PageView, { content: c, layout, form, slug: 'demo-page' }));

describe('first draft from a campaign', () => {
  it('uses only campaign facts; benefits, testimonials, images and contact start empty', () => {
    const c = first();
    expect(c.headline).toBeTruthy(); expect(c.benefits).toEqual([]); expect(c.testimonials).toEqual([]); expect(c.heroImage).toBeNull();
    expect(c.contact).toEqual({ phone: '', whatsapp: '', email: '', address: '' });
    const v = visibleSections(c);
    expect(v.benefits).toBe(false); expect(v.trust).toBe(false); expect(v.contact).toBe(false); expect(v.service).toBe(true);
  });
  it('omitted sections do not appear in the HTML', () => {
    const out = html(first());
    expect(out).not.toMatch(/What customers say|Why choose this|id="contact"/);
  });
});

describe('content sanitising', () => {
  it('only https image URLs; no script, data, javascript or credentials', () => {
    for (const bad of ['javascript:alert(1)', 'data:text/html,x', 'http://a.com/x.png', 'https://u:p@a.com/x.png', 'https://a.com/x y.png', 'https://a.com/"onerror=1']) expect(cleanUrl(bad), bad).toBe('');
    expect(cleanUrl('https://cdn.example.com/a.png')).toBe('https://cdn.example.com/a.png');
  });
  it('strips markup, rejects bad colours/phones/emails, keeps a way to reply, drops unknown fields', () => {
    const c = sanitizePageContent({ headline: '<img src=x onerror=1>Hi', brandColor: 'red;background:url(x)', contact: { phone: 'abc', email: 'nope', whatsapp: '+234 803 123 4567' },
      form: { fields: [{ key: 'message', label: 'Msg' }, { key: 'ssn', label: 'x' }, { key: 'message', label: 'dup' }] }, show: { form: false, benefits: 'yes' } });
    expect(c.headline).toBe('Hi'); expect(c.brandColor).toBe('#7c3aed');
    expect(c.contact.phone).toBe(''); expect(c.contact.email).toBe(''); expect(c.contact.whatsapp).toBe('+234 803 123 4567');
    expect(c.form.fields.map((f) => f.key)).toEqual(['message', 'email']);
    expect(c.show.form).toBe(false); expect(c.show.benefits).toBe(true);
  });
  it('testimonials need both a quote and an author', () => {
    expect(sanitizePageContent({ testimonials: [{ quote: 'Great' }, { quote: 'Great', author: 'Ada' }] }).testimonials).toHaveLength(1);
  });
  it('page text is escaped in the rendered HTML', () => {
    const c = sanitizePageContent({ headline: 'A & B', subheadline: '"quoted" <b>x</b>' });
    expect(html(c)).toContain('A &amp; B');
    expect(html(c)).not.toContain('<b>x</b>');
  });
});

describe('slugs', () => {
  it('slugify and validate', () => {
    expect(slugify('Teeth Whitening — Lagos!')).toBe('teeth-whitening-lagos');
    expect(validSlug('teeth-whitening-lagos')).toBe(true);
    for (const bad of ['ab', 'a--b', '-ab', 'ab-', 'Admin', 'admin', 'api', 'a/b', '../x', 'x'.repeat(70)]) expect(validSlug(bad), bad).toBe(false);
  });
});

describe('rendering', () => {
  const c = sanitizePageContent({ business: 'Smile Co', headline: 'Brighter teeth', subheadline: 'Whitening in Lagos', contact: { phone: '+234 803 123 4567', whatsapp: '2348031234567', email: 'hi@smile.test' }, benefits: [{ title: 'Quick', text: 'One visit' }], brandColor: '#112233' });
  it('every layout renders the headline, and phone/WhatsApp/email links', () => {
    for (const l of ['classic', 'split', 'minimal'] as const) {
      const out = html(c, 'off', l);
      expect(out).toContain('Brighter teeth'); expect(out).toContain('href="tel:+2348031234567"'); expect(out).toContain('https://wa.me/2348031234567'); expect(out).toContain('mailto:hi@smile.test'); expect(out).toContain(`data-layout="${l}"`);
    }
  });
  it('form modes: off has no form, preview is disabled and labelled, live is enabled with a required consent box', () => {
    expect(html(c, 'off')).not.toContain('<form');
    const p = html(c, 'preview'); expect(p).toContain('<form'); expect(p).toContain('not connected'); expect(p).toMatch(/<button[^>]*disabled/);
    const l = html(c, 'live'); expect(l).toContain('name="consent"'); expect(l).not.toMatch(/<button[^>]*disabled/); expect(l).toContain('required'); expect(l).toContain('name="website"');
  });
  it('external links are safe and the page carries no script tags', () => {
    const out = html(c, 'live'); expect(out).not.toMatch(/<script/i); expect(out).toMatch(/wa\.me[^>]*rel="noopener noreferrer"/);
  });
  it('text stays readable on any brand colour', () => { expect(onColor('#ffffff')).toBe('#111827'); expect(onColor('#000000')).toBe('#ffffff'); expect(onColor('#7c3aed')).toBe('#ffffff'); });
  it('whatsappHref rejects too-short numbers', () => { expect(whatsappHref('123')).toBe(''); });
});

describe('publish rules', () => {
  it('needs a headline, and a way to reach the business: the form or a contact method', () => {
    expect(publishProblems(sanitizePageContent({}))).toEqual(['Add a headline.']);
    expect(publishProblems(sanitizePageContent({ headline: 'x', show: { form: false } }))).toHaveLength(1);
    expect(publishProblems(sanitizePageContent({ headline: 'x', show: { form: false }, contact: { phone: '+234 803 123 4567' } }))).toEqual([]);
  });
});

describe('migration 33_campaign_pages', () => {
  const up = readFileSync('prisma/migrations/33_campaign_pages/migration.sql', 'utf8'), down = readFileSync('prisma/migrations/33_campaign_pages/down.sql', 'utf8');
  it('creates only CampaignPage, with cascading keys and a unique slug, and drops nothing', () => {
    expect(Array.from(up.matchAll(/CREATE TABLE `(\w+)`/g)).map((m) => m[1])).toEqual(['CampaignPage']);
    expect(up).toContain('UNIQUE INDEX `CampaignPage_slug_key`'); expect(up).toContain('UNIQUE INDEX `CampaignPage_studioId_key`');
    expect(up.match(/ON DELETE CASCADE/g)).toHaveLength(2); expect(up).not.toMatch(/DROP |TRUNCATE|DELETE FROM|UPDATE `/i);
    expect(Array.from(down.matchAll(/DROP TABLE IF EXISTS `(\w+)`/g)).map((m) => m[1])).toEqual(['CampaignPage']);
  });
});
