import { prisma } from '@/lib/prisma';
import { slugify } from '@/lib/agents/html';
import { aiConfigured, aiJson, fence, JSON_ONLY, NoAi, UNTRUSTED_RULE } from './ai';
import { dedupeKey, nearDuplicate, tokens } from './similar';
import type { OrgContext } from './context';

export const MAX_NEW_PER_RUN = 5;
export const MAX_OPEN = 10;
const INTENTS = ['informational', 'commercial', 'transactional', 'navigational', 'local'];
const clip = (v: unknown, n: number) => (typeof v === 'string' ? v.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim().slice(0, n) : '');

interface Idea { topic: string; keyword: string; intent: string; rationale: string }

/** No AI available: the owner's own topic list, nothing invented. Clearly labelled as "rules" in the dashboard. */
function ideasFromConfig(ctx: OrgContext): Idea[] {
  return ctx.cfg.topics.map((topic) => {
    const k = ctx.cfg.keywords.find((x) => tokens(topic).includes(tokens(x)[0] ?? '')) ?? tokens(topic).slice(0, 3).join(' ');
    return { topic, keyword: k, intent: /\b(price|cost|cheap|best|vs|compare|review)\b/i.test(topic) ? 'commercial' : /\b(near me|in [A-Z])\b/.test(topic) ? 'local' : 'informational', rationale: 'From the topic list you gave your Visibility Agent.' };
  });
}

async function ideasFromAi(ctx: OrgContext, existing: string[]): Promise<Idea[]> {
  const b = ctx.cfg.business;
  const out = await aiJson<{ opportunities?: Array<Record<string, unknown>> }>(ctx.user, {
    system: ['You research article opportunities for ONE business website. Suggest topics real customers of this business would search for or ask.', UNTRUSTED_RULE, JSON_ONLY,
      '{ "opportunities": [ { "topic": string (a specific article title idea), "keyword": string (the phrase a buyer would type), "intent": "informational"|"commercial"|"transactional"|"navigational"|"local", "rationale": string (one sentence: why this business should write it, based ONLY on the business facts given) } ] }',
      'Give 5 to 8. Never state search volumes, rankings, competitor data or statistics: you do not have them. Do not repeat or lightly reword any existing title. Prefer genuine questions and decisions over generic listicles.'].join('\n'),
    prompt: `Business: ${b.name}\nWhat it does: ${b.about}\nAudience: ${b.audience}\nTone: ${ctx.cfg.tone}\nTarget keywords: ${ctx.cfg.keywords.join(', ')}\nTopics the owner listed: ${ctx.cfg.topics.join(' | ')}\nExisting or already-planned titles (do not repeat): ${existing.slice(0, 60).join(' | ')}\n${fence('website pages', ctx.pages.slice(0, 40).map((p) => p.title ?? p.url))}`,
    maxTokens: 1600, temperature: 0.7,
  });
  return (Array.isArray(out.opportunities) ? out.opportunities : []).map((o) => ({ topic: clip(o.topic, 190), keyword: clip(o.keyword, 100), intent: INTENTS.includes(String(o.intent)) ? String(o.intent) : 'informational', rationale: clip(o.rationale, 380) }));
}

/** Finds new topics worth writing about and stores them. Never stores a topic that is the same idea as one already seen (written, planned, dismissed, or published). */
export async function discoverOpportunities(ctx: OrgContext): Promise<{ created: number; source: 'ai' | 'rules'; notice?: string }> {
  const seen = await prisma.contentOpportunity.findMany({ where: { orgId: ctx.orgId }, select: { topic: true, status: true } });
  const open = seen.filter((s) => s.status === 'new' || s.status === 'briefed' || s.status === 'queued').length;
  if (open >= MAX_OPEN) return { created: 0, source: 'rules', notice: `You already have ${open} topics waiting. Write or dismiss some first.` };
  const known = [...seen.map((s) => s.topic), ...ctx.existingTitles];
  let ideas: Idea[], source: 'ai' | 'rules' = 'rules', notice: string | undefined;
  try { ideas = aiConfigured() ? await ideasFromAi(ctx, known) : ideasFromConfig(ctx); if (aiConfigured()) source = 'ai'; else notice = 'No AI is available, so topics came from your own topic list.'; }
  catch (e) { if (!(e instanceof NoAi)) console.error('[content] topic discovery failed:', e instanceof Error ? e.message.slice(0, 160) : 'error'); ideas = ideasFromConfig(ctx); notice = e instanceof NoAi && e.reason === 'allowance' ? 'Your daily AI allowance is used up, so topics came from your own topic list.' : 'The AI was not available, so topics came from your own topic list.'; }
  let created = 0; const taken = [...known];
  for (const i of ideas) {
    if (created >= MAX_NEW_PER_RUN || open + created >= MAX_OPEN) break;
    if (!i.topic || i.topic.length < 8 || !i.keyword) continue;
    if (taken.some((t) => nearDuplicate(t, i.topic))) continue;
    try { await prisma.contentOpportunity.create({ data: { orgId: ctx.orgId, agentId: ctx.agent.id, topic: i.topic, keyword: i.keyword, intent: i.intent, rationale: i.rationale || 'Relevant to your business.', source, dedupeKey: dedupeKey(i.topic) } }); created++; taken.push(i.topic); }
    catch (e) { if (!String(e).includes('Unique')) throw e; }
  }
  return { created, source, notice };
}

/** A person adds a topic of their own. */
export async function addOpportunity(orgId: string, agentId: string | null, i: { topic?: unknown; keyword?: unknown; intent?: unknown; rationale?: unknown }): Promise<{ id: string } | { error: string }> {
  const topic = clip(i.topic, 190), keyword = clip(i.keyword, 100) || tokens(topic).slice(0, 3).join(' ');
  if (topic.length < 8) return { error: 'Describe the article in a few words (at least 8 characters).' };
  const mine = await prisma.contentOpportunity.findMany({ where: { orgId }, select: { topic: true } });
  if (mine.some((m) => nearDuplicate(m.topic, topic))) return { error: 'You already have a topic that covers this.' };
  const row = await prisma.contentOpportunity.create({ data: { orgId, agentId, topic, keyword, intent: INTENTS.includes(String(i.intent)) ? String(i.intent) : 'informational', rationale: clip(i.rationale, 380) || 'Added by your team.', source: 'manual', dedupeKey: dedupeKey(topic) } });
  return { id: row.id };
}
export const topicSlug = (t: string) => slugify(t, 120);
