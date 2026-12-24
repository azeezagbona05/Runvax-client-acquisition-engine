// The writing agent. It only ever produces material for a person to review; nothing here publishes.
import OpenAI from 'openai';
import { productFacts } from '@/lib/nova';
import type { PostRef } from './contentShared';
import { slugify } from './contentShared';

export interface Brief {
  intent: string; audience: string; angle: string; answer: string;
  outline: string[]; questions: string[]; links: Array<{ slug: string; title: string }>; avoid: string[];
}
export interface Written { title: string; description: string; tags: string[]; body: string }

const client = () => new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
const MODEL = 'gpt-4o';

export async function json<T>(prompt: string, max: number, temperature: number): Promise<T> {
  const c = await client().chat.completions.create({ model: MODEL, max_tokens: max, temperature, response_format: { type: 'json_object' }, messages: [{ role: 'user', content: prompt }] });
  try { return JSON.parse(c.choices[0]?.message?.content ?? '{}') as T; } catch { throw new Error('The model returned something that was not valid JSON.'); }
}

const POSITIONING = 'RUNVAX: AI agents that help a business find its next customers and then approach, engage and acquire them.';

export async function makeBrief(keyword: string, links: PostRef[], existingTitles: string[]): Promise<Brief> {
  const b = await json<Partial<Brief>>(`${POSITIONING}
Plan one blog post for the search "${keyword}". Plan only; do not write the post.

Facts you may rely on about RUNVAX (do not go beyond them):
"""
${productFacts()}
"""
Existing posts (do not duplicate):
${existingTitles.slice(0, 120).map((t) => `- ${t}`).join('\n')}

Return strict JSON: { "intent": "what the searcher wants, one sentence", "audience": "who they are", "angle": "what makes this post different from existing ones", "answer": "the direct answer to the search in 1-2 sentences, for the opening", "outline": ["## heading", "..."] (5-7 headings), "questions": ["related questions the post should answer"] (3-5), "avoid": ["claims or topics that would need data we do not have"] }`, 1200, 0.5);
  return {
    intent: String(b.intent ?? ''), audience: String(b.audience ?? ''), angle: String(b.angle ?? ''), answer: String(b.answer ?? ''),
    outline: (b.outline ?? []).map(String).slice(0, 10), questions: (b.questions ?? []).map(String).slice(0, 8), avoid: (b.avoid ?? []).map(String).slice(0, 8),
    links: links.map((p) => ({ slug: p.slug, title: p.title })),
  };
}

export async function writeDraft(keyword: string, title: string, brief: Brief): Promise<Written> {
  const w = await json<Partial<Written>>(`You write for the RUNVAX blog. ${POSITIONING}

Write the post described by this brief.
Search: ${keyword}
Working title: ${title}
Brief: ${JSON.stringify({ intent: brief.intent, audience: brief.audience, angle: brief.angle, answer: brief.answer, outline: brief.outline, questions: brief.questions })}

The only facts you may state about RUNVAX:
"""
${productFacts()}
"""
Rules:
- Never invent features, integrations, prices, statistics, percentages, time saved, customers, testimonials, quotes, sources or case studies. If a point needs data you do not have, leave it out or describe it without numbers.
- Open with a direct 1-2 sentence answer to the search. Then ## sections following the outline. No H1, no frontmatter.
- 800-1200 words. Plain, specific English; short paragraphs; no stock phrases such as "delve", "game-changer", "unlock the power", "in today's fast-paced world".
- Link to these existing posts where they fit naturally, using exactly [anchor text](/blog/slug), at least 3 of them:
${brief.links.map((l) => `  - /blog/${l.slug}: ${l.title}`).join('\n')}
- Do not link anywhere else on this site.
- Mention RUNVAX in one dedicated section only, in proportion to the topic.

Return strict JSON: { "title": "under 60 characters, contains the search words", "description": "one sentence, 120-155 characters", "tags": ["${keyword}", "..."] (3-5, the first is the search), "body": "markdown" }`, 3500, 0.7);
  if (!w.body || !w.title) throw new Error('The model returned an incomplete draft.');
  return { title: String(w.title), description: String(w.description ?? ''), tags: (w.tags ?? [keyword]).map(String).slice(0, 6), body: String(w.body) };
}

/** A second pass: which statements about RUNVAX are not backed by the product facts? */
export async function factCheck(body: string): Promise<Array<{ statement: string; problem: string }>> {
  const r = await json<{ issues?: Array<{ statement?: string; problem?: string }> }>(`Check this blog post against the facts below. List every statement about what RUNVAX does, costs or has achieved that the facts do not support, and every invented statistic, quote, customer or source. Ignore general advice that makes no claim about RUNVAX.

FACTS:
"""
${productFacts()}
"""
POST:
"""
${body}
"""
Return strict JSON: { "issues": [ { "statement": "exact sentence", "problem": "why it is unsupported" } ] }. An empty list means nothing was found.`, 1500, 0);
  return (r.issues ?? []).filter((i) => i.statement).slice(0, 20).map((i) => ({ statement: String(i.statement), problem: String(i.problem ?? '') }));
}

export const slugFor = (title: string) => slugify(title);
