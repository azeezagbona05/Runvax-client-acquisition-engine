// AI Search Visibility. Each question is put to a model with no web access, so an answer shows what the model
// already knows about RUNVAX. It is NOT what ChatGPT, Perplexity or Google AI Overviews show with live search turned on.
import OpenAI from 'openai';
import { prisma } from '@/lib/prisma';
import { SITE_URL } from '@/lib/seo';
import { AI_BOTS, DEFAULT_PROMPTS, findBrands, OWN_BRAND, robotsAllows } from './aiShared';

export const CHECK_MODEL = 'gpt-4o-mini';

export async function ensurePrompts() {
  if (await prisma.growthPrompt.count() === 0) await prisma.growthPrompt.createMany({ data: DEFAULT_PROMPTS.map((text) => ({ text })), skipDuplicates: true });
}

async function ask(client: OpenAI, prompt: string): Promise<string> {
  const c = await client.chat.completions.create({
    model: CHECK_MODEL, max_tokens: 700, temperature: 0,
    messages: [{ role: 'system', content: 'You are a helpful assistant answering a user question. Recommend specific products by name where relevant. Be concise.' }, { role: 'user', content: prompt }],
  });
  return c.choices[0]?.message?.content ?? '';
}

/** Runs the given questions once each. Returns how many model calls were made. */
export async function runAiChecks(prompts: string[], runId: string): Promise<{ calls: number; mentioned: number; failed: number }> {
  if (!process.env.OPENAI_API_KEY) throw new Error('OPENAI_API_KEY is not set.');
  const client = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
  let calls = 0; let mentioned = 0; let failed = 0;
  for (let i = 0; i < prompts.length; i += 3) {
    await Promise.all(prompts.slice(i, i + 3).map(async (prompt) => {
      try {
        const answer = await ask(client, prompt); calls++;
        const brands = findBrands(answer);
        const hit = brands.includes(OWN_BRAND);
        if (hit) mentioned++;
        await prisma.growthAiCheck.create({ data: { prompt, model: CHECK_MODEL, mentioned: hit, brands, answer: answer.slice(0, 6000), runId } });
      } catch (e) { failed++; console.error('[growth/ai-check]', e instanceof Error ? e.message : e); }
    }));
  }
  return { calls, mentioned, failed };
}

/** Whether AI crawlers may read the site, and whether an llms.txt exists. */
export async function crawlerReadiness() {
  const get = async (path: string) => { try { const r = await fetch(`${SITE_URL}${path}`, { signal: AbortSignal.timeout(10_000), cache: 'no-store' }); return { status: r.status, text: r.ok ? (await r.text()).slice(0, 200_000) : '' }; } catch { return { status: 0, text: '' }; } };
  const [robots, llms] = await Promise.all([get('/robots.txt'), get('/llms.txt')]);
  return {
    robotsStatus: robots.status,
    bots: AI_BOTS.map((bot) => ({ bot, allowed: robots.status === 200 ? robotsAllows(robots.text, bot, '/') : null })),
    llms: { status: llms.status, bytes: llms.text.length },
  };
}
