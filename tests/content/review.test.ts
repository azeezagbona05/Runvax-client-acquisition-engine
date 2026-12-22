import { describe, it, expect } from 'vitest';
import { reviewArticle, unsupportedClaims, type ReviewCtx, type ReviewInput } from '@/lib/content/review';
import { dedupeKey, nearDuplicate } from '@/lib/content/similar';
import { faqSchema, stripUnverifiedLinks } from '@/lib/content/generate';
import { goodArticle, goodHtml } from '../helpers/articleFixture';

const KW = 'dental implant aftercare';
const ctx = (over: Partial<ReviewCtx> = {}): ReviewCtx => ({ businessName: 'Bright Dental', about: 'A dental clinic in Lagos. Implants from 2 visits.', keywords: ['dental implants'], topic: KW, sourceText: 'Consultation is free. Implants take 3 months to heal.', existing: [], pages: [{ url: 'https://bright.example/implants', title: 'Dental implants in Lagos' }], siteHosts: ['bright.example'], ...over });
const input = (over: Partial<ReviewInput> = {}): ReviewInput => ({ ...goodArticle('one', KW), primaryKeyword: KW, featuredImageUrl: null, featuredImageAlt: null, source: 'ai', ...over });
const failing = (r: ReturnType<typeof reviewArticle>) => r.checks.filter((c) => c.blocker).map((c) => c.id);

describe('quality review', () => {
  it('passes a sound article, and says what it cannot prove', () => {
    const r = reviewArticle(input(), ctx());
    expect(failing(r)).toEqual([]); expect(r.passed).toBe(true); expect(r.score).toBeGreaterThanOrEqual(70);
    expect(r.checks.find((c) => c.id === 'claims')!.detail).toMatch(/cannot prove/i);
  });
  it('blocks invented statistics, prices, awards and "studies show"', () => {
    for (const bad of ['<p>Implants succeed in 98% of cases.</p>', '<p>The treatment costs $4,500 on average.</p>', '<p>Studies show that patients heal faster.</p>', '<p>We are an award-winning clinic.</p>', '<p>“We loved every minute of the visit and recommend it” — Amaka</p>']) {
      const r = reviewArticle(input({ contentHtml: goodHtml('one', KW, bad) }), ctx()); expect(failing(r), bad).toContain('claims'); expect(r.passed).toBe(false);
    }
  });
  it('lets a figure through only when the business itself supplied it', () => {
    expect(failing(reviewArticle(input({ contentHtml: goodHtml('one', KW, '<p>Healing takes about 3 months.</p>') }), ctx()))).not.toContain('claims');
    expect(unsupportedClaims('It heals in 6 months, 12%.', 'It heals in 6 months')).toEqual(['12%']);
  });
  it("treats a person's own claims as a warning, because the business is the source of truth", () => {
    const r = reviewArticle(input({ source: 'manual', contentHtml: goodHtml('one', KW, '<p>Our price is $4,500.</p>') }), ctx());
    expect(r.checks.find((c) => c.id === 'claims')!.status).toBe('warn'); expect(failing(r)).not.toContain('claims');
  });
  it('blocks keyword stuffing, an off-intent opening, missing keyword and thin content', () => {
    expect(failing(reviewArticle(input({ contentHtml: goodHtml('one', KW) + `<p>${(KW + ' ').repeat(40)}</p>` }), ctx()))).toContain('keyword');
    expect(failing(reviewArticle(input({ primaryKeyword: 'cheap car insurance quotes', title: 'Something else', contentHtml: goodHtml('one', KW) }), ctx({ topic: 'cheap car insurance quotes' })))).toEqual(expect.arrayContaining(['keyword']));
    expect(failing(reviewArticle(input({ primaryKeyword: '' }), ctx()))).toContain('keyword');
    expect(failing(reviewArticle(input({ contentHtml: `<h2>A</h2><p>${KW} is short.</p><h2>B</h2><p>Too short.</p>` }), ctx()))).toContain('length');
  });
  it('blocks near-copies of the organization’s own articles, but not different ones', () => {
    const copy = goodHtml('one', KW).replace(/<\/p>/, ' Extra.</p>');
    expect(failing(reviewArticle(input(), ctx({ existing: [{ title: 'Other', text: copy.replace(/<[^>]+>/g, ' ') }] })))).toContain('duplication');
    expect(failing(reviewArticle(input(), ctx({ existing: [{ title: 'Different', text: goodHtml('two', 'tooth whitening costs').replace(/<[^>]+>/g, ' ') }] })))).not.toContain('duplication');
    expect(failing(reviewArticle(input({ title: 'Dental implant aftercare guide' }), ctx({ existing: [{ title: 'Dental implant aftercare guide', text: 'x' }] })))).toContain('duplication');
  });
  it('requires SEO metadata, heading structure, alt text on an image, and no unverified links', () => {
    expect(failing(reviewArticle(input({ seoTitle: '', metaDescription: '' }), ctx()))).toContain('metadata');
    expect(failing(reviewArticle(input({ contentHtml: '<p>' + goodHtml('one', KW).replace(/<\/?h2>/g, '') + '</p>' }), ctx()))).toContain('headings');
    expect(failing(reviewArticle(input({ featuredImageUrl: 'https://img.example/a.png', featuredImageAlt: '' }), ctx()))).toContain('image');
    expect(failing(reviewArticle(input({ featuredImageUrl: 'https://img.example/a.png', featuredImageAlt: 'A clinic' }), ctx()))).not.toContain('image');
    expect(failing(reviewArticle(input({ contentHtml: goodHtml('one', KW, '<p>See <a href="https://invented-journal.example/x">this</a>.</p>') }), ctx()))).toContain('links');
    expect(failing(reviewArticle(input({ contentHtml: goodHtml('one', KW, '<p>See <a href="https://bright.example/implants">our page</a>.</p>') }), ctx()))).not.toContain('links');
  });
  it('blocks template text and an article that calls itself an AI; flags filler', () => {
    expect(failing(reviewArticle(input({ source: 'rules' }), ctx()))).toContain('origin');
    expect(failing(reviewArticle(input({ contentHtml: goodHtml('one', KW, '<p>As an AI language model I cannot say.</p>') }), ctx()))).toContain('brand');
    expect(reviewArticle(input({ contentHtml: goodHtml('one', KW, "<p>In today's fast-paced world, delve into this game-changer.</p>") }), ctx()).checks.find((c) => c.id === 'brand')!.status).toBe('warn');
  });
  it('suggests internal links but never changes the article', () => {
    const html = goodHtml('one', KW, '<p>Dental implants in Lagos are common.</p>');
    const r = reviewArticle(input({ contentHtml: html }), ctx()); expect(r.suggestions.internalLinks[0]?.url).toBe('https://bright.example/implants');
  });
});

describe('text helpers', () => {
  it('treats reworded topics as the same idea', () => {
    expect(dedupeKey('Cost of dental implants')).toBe(dedupeKey('dental implants cost'));
    expect(dedupeKey('dental implants cost')).not.toBe(dedupeKey('teeth whitening cost'));
    expect(nearDuplicate('How much do dental implants cost', 'Dental implants cost: what to expect')).toBe(true);
  });
  it('removes links the business never supplied and builds FAQ data from the article', () => {
    const out = stripUnverifiedLinks('<p><a href="https://made-up.example/a">a study</a> and <a href="https://bright.example/x">us</a></p>', { siteHosts: ['bright.example'], sourceText: '' });
    expect(out).not.toContain('made-up.example'); expect(out).toContain('a study'); expect(out).toContain('bright.example/x');
    const f = faqSchema(goodHtml('one', KW)) as { mainEntity: unknown[] };
    expect(f.mainEntity).toHaveLength(2); expect(faqSchema('<p>none</p>')).toBeNull();
  });
});
