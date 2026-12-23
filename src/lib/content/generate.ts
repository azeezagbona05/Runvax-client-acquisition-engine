import { htmlToText, sanitizeHtml } from '@/lib/agents/html';
import { LENGTHS } from '@/lib/agents/kinds';
import { aiJson, fence, JSON_ONLY, UNTRUSTED_RULE } from './ai';
import type { OrgContext } from './context';
import { tokens } from './similar';

export interface Brief { title: string; primaryKeyword: string; secondaryKeywords: string[]; intent: string; audience: string; angle: string; outline: Array<{ heading: string; points: string[] }>; faqs: string[]; avoid: string[]; facts: string[]; builtBy: 'ai' | 'rules' }
export interface Article { title: string; excerpt: string; seoTitle: string; metaDescription: string; contentHtml: string; secondaryKeywords: string[]; categories: string[]; tags: string[]; featuredImageAlt: string | null; schemaJson: Record<string, unknown> | null }
const clip = (v: unknown, n: number) => (typeof v === 'string' ? v.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim().slice(0, n) : '');
const list = (v: unknown, n: number, max: number) => (Array.isArray(v) ? v : []).map((x) => clip(x, max)).filter(Boolean).slice(0, n);

/** A plain structure when no AI is available: honest and generic, labelled "rules". It still lets a person write from it. */
export function rulesBrief(opp: { topic: string; keyword: string; intent: string }, ctx: OrgContext): Brief {
  return { title: opp.topic, primaryKeyword: opp.keyword, secondaryKeywords: ctx.cfg.keywords.filter((k) => k !== opp.keyword).slice(0, 4), intent: opp.intent, audience: ctx.cfg.business.audience || 'prospective customers', angle: `A practical answer to: ${opp.topic}`,
    outline: [{ heading: 'The short answer', points: ['Answer the question directly in two sentences'] }, { heading: 'What to consider', points: ['The main factors', 'Common mistakes'] }, { heading: 'How to decide', points: ['A simple checklist'] }, { heading: 'Frequently asked questions', points: [] }],
    faqs: [], avoid: ['statistics or prices that are not in the supplied facts', 'testimonials or awards'], facts: ctx.excerpts.slice(0, 6).map((x) => x.slice(0, 300)), builtBy: 'rules' };
}

export async function buildBrief(opp: { topic: string; keyword: string; intent: string }, ctx: OrgContext): Promise<Brief> {
  const b = ctx.cfg.business;
  const r = await aiJson<Record<string, unknown>>(ctx.user, {
    system: ['You write an article brief for ONE business website. Plan the article; do not write it.', UNTRUSTED_RULE, JSON_ONLY,
      '{ "title": string, "secondaryKeywords": string[] (max 5), "angle": string (what makes this useful and different), "outline": [ { "heading": string, "points": string[] } ] (4 to 7 sections; the last is "Frequently asked questions"), "faqs": string[] (2 to 4 real buyer questions), "avoid": string[] }',
      'Plan only from the business facts given. Do not plan sections that need statistics, studies, prices, awards or testimonials that are not in the facts.'].join('\n'),
    prompt: `Business: ${b.name}\nAbout: ${b.about}\nAudience: ${b.audience}\nTopic: ${opp.topic}\nPrimary keyword: ${opp.keyword}\nSearch intent: ${opp.intent}\n${fence('what the business website says', ctx.excerpts)}`,
    maxTokens: 1200, temperature: 0.4,
  });
  const outline = (Array.isArray(r.outline) ? r.outline : []).slice(0, 7).map((o) => { const x = o as Record<string, unknown>; return { heading: clip(x.heading, 120), points: list(x.points, 4, 160) }; }).filter((o) => o.heading);
  if (outline.length < 3) return rulesBrief(opp, ctx);
  // The facts come from the organization's own material, never from the model's answer.
  return { title: clip(r.title, 190) || opp.topic, primaryKeyword: opp.keyword, secondaryKeywords: list(r.secondaryKeywords, 5, 80), intent: opp.intent, audience: b.audience || 'prospective customers', angle: clip(r.angle, 300), outline, faqs: list(r.faqs, 4, 160), avoid: list(r.avoid, 6, 160), facts: ctx.excerpts.slice(0, 6).map((x) => x.slice(0, 300)), builtBy: 'ai' };
}

/** FAQPage structured data from the article's own "Frequently asked questions" section. Null when it has none. */
export function faqSchema(html: string): Record<string, unknown> | null {
  const at = html.search(/<h2[^>]*>\s*Frequently asked questions/i); if (at === -1) return null;
  const qa = Array.from(html.slice(at).matchAll(/<h3[^>]*>([\s\S]*?)<\/h3>\s*((?:<p>[\s\S]*?<\/p>\s*)+)/gi)).slice(0, 6).map((m) => ({ '@type': 'Question', name: htmlToText(m[1]), acceptedAnswer: { '@type': 'Answer', text: htmlToText(m[2]) } })).filter((q) => q.name && q.acceptedAnswer.text);
  return qa.length ? { '@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: qa } : null;
}

/** Removes links the business never supplied: the model may not invent references. Links to the business's own site and to its supplied material stay. */
export function stripUnverifiedLinks(html: string, ctx: Pick<OrgContext, 'siteHosts' | 'sourceText'>): string {
  const src = ctx.sourceText.toLowerCase();
  return html.replace(/<a\b[^>]*href="https?:\/\/([^/"]+)[^"]*"[^>]*>([\s\S]*?)<\/a>/gi, (m, host: string, inner: string) => {
    const h = host.replace(/^www\./, '').toLowerCase();
    return ctx.siteHosts.some((s) => h === s || h.endsWith('.' + s)) || src.includes(h) ? m : inner;
  });
}

export async function writeArticle(brief: Brief, ctx: OrgContext, o: { fixes?: string[]; previous?: Article } = {}): Promise<Article> {
  const b = ctx.cfg.business; const words = LENGTHS[ctx.cfg.length];
  const r = await aiJson<Record<string, unknown>>(ctx.user, {
    system: [`You write ONE article for the website of a business. Tone: ${ctx.cfg.tone}. About ${words} words (never under 400). Language: the business's own.`, UNTRUSTED_RULE, JSON_ONLY,
      '{ "title": string, "excerpt": string (max 200 characters), "seoTitle": string (max 60 characters), "metaDescription": string (100 to 155 characters), "contentHtml": string, "secondaryKeywords": string[], "categories": string[] (1 or 2), "tags": string[] (up to 5), "featuredImageAlt": string (describes an image that would suit the article) }',
      '- contentHtml uses only <h2>, <h3>, <p>, <ul>, <ol>, <li>, <strong>, <em>, <blockquote>. No <h1>, images, scripts or links. Follow the outline. Answer the question in the first paragraph and use the primary keyword naturally in it, never more than a few times in total.',
      '- Finish with an <h2>Frequently asked questions</h2> section: each question as <h3> and a plain answer in <p>.',
      '- TRUTH RULES. Use ONLY the supplied facts and general, widely-known knowledge. NEVER invent or estimate statistics, percentages, prices, amounts, dates, studies, laws, awards, certifications, client names, case studies or testimonials, and never write "studies show" or "research shows". If a figure was not supplied, describe the idea without a number.',
      '- Original and specific, written for the reader. No filler openings, no stock phrases, no hard sell: mention the business at most once or twice. Never say you are an AI.'].join('\n'),
    prompt: `Business: ${b.name}\nAbout: ${b.about}\nAudience: ${brief.audience}\nPrimary keyword: ${brief.primaryKeyword}\nSecondary keywords: ${brief.secondaryKeywords.join(', ')}\nSearch intent: ${brief.intent}\nTitle idea: ${brief.title}\nAngle: ${brief.angle}\nOutline:\n${brief.outline.map((s) => `- ${s.heading}: ${s.points.join('; ')}`).join('\n')}\nFAQs to answer: ${brief.faqs.join(' | ')}\nAvoid: ${brief.avoid.join('; ')}\nDo not repeat these existing articles: ${ctx.existingTitles.slice(0, 30).join(' | ')}\n${fence('facts the business supplied', brief.facts)}` +
      (o.fixes?.length ? `\n\nA reviewer rejected the previous version. Fix EXACTLY these problems and keep everything else:\n${o.fixes.map((f) => `- ${f}`).join('\n')}\nPrevious version:\n${o.previous?.contentHtml.slice(0, 9000) ?? ''}` : ''),
    maxTokens: 4000, temperature: o.fixes ? 0.3 : 0.6,
  });
  const html = stripUnverifiedLinks(sanitizeHtml(String(r.contentHtml ?? ''), 120_000), ctx);
  if (htmlToText(html).length < 600) throw new Error('The writer returned an article that was too short.');
  return {
    title: clip(r.title, 190) || brief.title, excerpt: clip(r.excerpt, 380) || htmlToText(html).slice(0, 190), seoTitle: clip(r.seoTitle, 120), metaDescription: clip(r.metaDescription, 300),
    contentHtml: html, secondaryKeywords: list(r.secondaryKeywords, 8, 80), categories: list(r.categories, 2, 60), tags: list(r.tags, 5, 60).filter((t) => tokens(t).length), featuredImageAlt: clip(r.featuredImageAlt, 200) || null, schemaJson: faqSchema(html),
  };
}
