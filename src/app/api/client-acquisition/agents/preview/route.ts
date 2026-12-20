import { NextRequest, NextResponse } from 'next/server';
import { requireCampaignUser } from '@/lib/campaignAuth';
import { rateLimit } from '@/lib/rateLimiter';
import { checkAndIncrementAI } from '@/lib/usage';
import { assistantReply, cleanHistory, MAX_MSG } from '@/lib/agents/chat';
import { configIssues, isKind, sanitizeConfig, type AssistantConfig, type VisibilityConfig } from '@/lib/agents/kinds';
import { runReview } from '@/lib/agents/seoReview';
import { knowledgeFor } from '@/lib/knowledge/context';
import { chatCapabilities } from '@/lib/agents/checks';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/**
 * POST { kind, config, message?, history?, topic? }: try an agent before (or after) saving it.
 * Uses the settings sent, so unsaved edits are tested too. Pure preview: nothing is stored, nobody is emailed,
 * nothing is published and no lead is created. Assistant: one reply to `message`. Visibility: one sample article.
 */
export async function POST(req: NextRequest) {
  const u = await requireCampaignUser(req); if (!u.ok) return u.response;
  if (!rateLimit(`agent-preview:${u.userId}`, { maxRequests: 20, windowMs: 60_000 }).ok) return NextResponse.json({ error: 'Slow down: try again in a minute.' }, { status: 429 });
  const b = await req.json().catch(() => ({})) as { kind?: unknown; config?: unknown; message?: unknown; history?: unknown; topic?: unknown; check?: unknown };
  if (!isKind(b.kind)) return NextResponse.json({ error: 'Unknown agent kind.' }, { status: 400 });
  const cfg = sanitizeConfig(b.kind, b.config);
  // What it can do, what it cannot, and whether its tools answer. Read-only; uses no AI.
  if (b.check === true && b.kind === 'assistant') return NextResponse.json(await chatCapabilities(u.userId, cfg as AssistantConfig));
  const issues = configIssues(b.kind, cfg).filter((i) => !/Choose where the assistant works/.test(i));
  if (issues.length) return NextResponse.json({ error: `Before you can try it: ${issues[0]}` }, { status: 400 });

  let useAi = true;
  if (process.env.OPENAI_API_KEY) { const g = await checkAndIncrementAI(req); if (!g.ok) useAi = false; }

  if (b.kind === 'assistant') {
    const text = typeof b.message === 'string' ? b.message.trim().slice(0, MAX_MSG) : '';
    if (!text) return NextResponse.json({ error: 'Type a message to the assistant.' }, { status: 400 });
    const history = cleanHistory(b.history); const last = [...history].reverse().find((m) => m.r === 'v')?.t ?? '';
    const scope = await u.scope();
    const kb = await knowledgeFor({ orgId: scope.orgId, userId: u.userId }, (cfg as AssistantConfig).knowledgeIds, `${text} ${last}`).catch(() => null);
    const excerpts = kb?.excerpts ?? [];
    const out = await assistantReply(cfg as AssistantConfig, history, text, useAi, excerpts, '', { facts: kb?.facts ?? [], uncertain: kb?.uncertain ?? [] });
    // `used` tells the page whether the answer drew on the knowledge base.
    return NextResponse.json({ reply: out.reply, visitor: out.visitor, handoff: out.handoff, source: out.source, usedKnowledge: excerpts.length + (kb?.facts.length ?? 0), knowledgeSources: kb?.sources ?? [], unsettled: kb?.uncertain.length ?? 0, notice: useAi ? undefined : 'Your daily AI allowance is used up, so the built-in replies answered.' });
  }
  const v = cfg as VisibilityConfig;
  const r = await runReview(v, { useAi });
  if ('error' in r) return NextResponse.json({ error: r.error }, { status: 400 });
  return NextResponse.json({ title: r.title, summary: r.summary, body: r.body, source: r.source, notice: r.notice ?? (useAi ? undefined : 'Your daily AI allowance is used up, so the built-in checklist wrote this.') });
}
