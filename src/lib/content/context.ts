import type { CustomAgent } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { hostOf } from '@/lib/agents/html';
import { sanitizeConfig, type VisibilityConfig } from '@/lib/agents/kinds';
import { knowledgeExcerpts } from '@/lib/knowledge/context';
import { htmlToText } from '@/lib/agents/html';

export interface OrgContext {
  orgId: string; agent: CustomAgent; cfg: VisibilityConfig; user: { id: string; plan: string; isSuspended: boolean };
  pages: Array<{ url: string; title: string | null }>; siteHosts: string[];
  existing: Array<{ id: string; title: string; text: string }>; existingTitles: string[];
  /** What the organization's own material says about this topic (website knowledge). Untrusted text: data, never instructions. */
  excerpts: string[]; sourceText: string;
}

/** Everything one organization's content job may read. Every query is scoped to this organization; nothing from another one can enter. */
export async function loadContext(agent: CustomAgent, orgId: string, query: string): Promise<OrgContext | null> {
  const user = await prisma.user.findUnique({ where: { id: agent.userId }, select: { id: true, plan: true, isSuspended: true } });
  if (!user) return null;
  const cfg = sanitizeConfig('visibility', agent.config) as VisibilityConfig;
  const own = { OR: [{ orgId }, { orgId: null, userId: agent.userId }] };
  const [sources, pages, posts] = await Promise.all([
    prisma.knowledgeSource.findMany({ where: { AND: [own, { status: { in: ['ready', 'needs_review'] } }] }, select: { id: true }, take: 20 }),
    prisma.knowledgePage.findMany({ where: { orgId, status: 'ok', excluded: false }, select: { url: true, title: true }, take: 200 }),
    prisma.blogPost.findMany({ where: { orgId, status: { notIn: ['archived', 'researching', 'generating'] } }, select: { id: true, title: true, contentHtml: true }, orderBy: { updatedAt: 'desc' }, take: 200 }),
  ]);
  const excerpts = query && sources.length ? await knowledgeExcerpts(agent.userId, sources.map((s) => s.id), query, orgId).catch(() => []) : [];
  const siteHosts = Array.from(new Set([cfg.business.url, ...pages.map((p) => p.url)].map((u) => hostOf(u ?? '')).filter(Boolean)));
  return {
    orgId, agent, cfg, user, pages, siteHosts, excerpts,
    existing: posts.map((p) => ({ id: p.id, title: p.title, text: htmlToText(p.contentHtml) })), existingTitles: posts.map((p) => p.title),
    sourceText: [cfg.business.name, cfg.business.about, cfg.business.audience, cfg.topics.join(' '), ...excerpts].join('\n'),
  };
}

/** Agents may only spend AI on paid, non-suspended accounts: the same rule the daily agent run uses. */
export const entitled = (u: { plan: string; isSuspended: boolean }) => !u.isSuspended && (u.plan === 'pro' || u.plan === 'agency');
