import { prisma } from '@/lib/prisma';
import { getAppUrl } from '@/lib/url';
import { escapeHtml } from '@/lib/agents/html';
import { ARTICLE_SOURCE } from './funnel';

export interface ArticleLink { url: string; name: string }

/** The published landing page of the campaign this visibility agent is attached to, or null (not attached, or the page is not published). */
export async function articleCampaignLink(agentId: string): Promise<ArticleLink | null> {
  try {
    const rows = await prisma.$queryRaw<Array<{ name: string; slug: string }>>`SELECT s.name name, p.slug slug FROM CampaignStudio s JOIN CampaignPage p ON p.studioId = s.id WHERE p.status = 'published' AND JSON_CONTAINS(s.funnel, JSON_QUOTE(${agentId}), '$.visibilityAgentIds') ORDER BY s.updatedAt DESC LIMIT 1`;
    return rows[0] ? { url: `${getAppUrl().replace(/\/$/, '')}/c/${rows[0].slug}`, name: rows[0].name } : null;
  } catch { return null; }
}

/** Adds one closing paragraph that links to the campaign page, tagged so the visit can be credited to this article. Nothing is stored. */
export function withArticleCta(body: string, link: ArticleLink, postSlug: string): string {
  const q = new URLSearchParams({ utm_source: ARTICLE_SOURCE, utm_medium: 'article', utm_campaign: 'visibility', utm_content: postSlug.slice(0, 100) });
  return `${body}<p><a href="${escapeHtml(`${link.url}?${q}`)}">${escapeHtml(`Learn more: ${link.name}`)}</a></p>`;
}
