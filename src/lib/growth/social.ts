// Social Media Growth: drafts for a person to publish, and the visitors social networks send. Nothing is posted from here:
// each network's publishing API needs an approved app.
import { prisma } from '@/lib/prisma';
import { getPost } from '@/lib/blog';
import { SITE_URL } from '@/lib/seo';
import { productFacts } from '@/lib/nova';
import { json } from './contentAgent';
import { tag, utmUrl, UTM_DEFAULTS } from './campaignShared';
import { windows } from './metrics';

export const SOCIAL_CHANNELS = ['linkedin', 'x', 'facebook', 'instagram'] as const;
export type SocialChannel = (typeof SOCIAL_CHANNELS)[number];
export const LIMITS: Record<SocialChannel, number> = { linkedin: 1300, x: 280, facebook: 700, instagram: 1500 };

/** X counts any link as 23 characters. */
export const postLength = (channel: string, body: string, link: string | null) => body.length + (link ? (channel === 'x' ? 23 : link.length) + 1 : 0);

export async function draftSocial(slug: string, channel: SocialChannel): Promise<{ body: string; link: string }> {
  const post = getPost(slug);
  if (!post) throw new Error('That blog post does not exist.');
  const link = utmUrl(SITE_URL, `/blog/${post.slug}`, { ...UTM_DEFAULTS[channel], campaign: tag(`blog-${post.slug}`) });
  const room = LIMITS[channel] - (channel === 'x' ? 24 : link.length + 1);
  const r = await json<{ body?: string }>(`Write one ${channel === 'x' ? 'post for X' : `${channel} post`} that shares this RUNVAX blog post. The link is added after your text, so do not include any link.
Title: ${post.title}
Summary: ${post.description}
Article (start):
"""
${post.content.slice(0, 3500)}
"""
Facts you may state about RUNVAX: only what the article and these say.
"""
${productFacts().slice(0, 3000)}
"""
Rules: at most ${room} characters. No invented numbers, customers or results. No engagement bait. At most 2 hashtags. Plain, specific English that gives one useful idea from the article.
Return strict JSON: { "body": "..." }`, 700, 0.7);
  if (!r.body) throw new Error('The model returned an empty post.');
  return { body: String(r.body).slice(0, 3000), link };
}

export async function socialTraffic(days: number, now = new Date()) {
  const { from, to } = windows(days, now);
  const rows = await prisma.growthVisit.findMany({ where: { createdAt: { gte: from, lt: to }, channel: 'social', isEntry: true }, select: { referrerHost: true, utmSource: true, day: true, visitor: true } });
  const by = new Map<string, Set<string>>();
  for (const r of rows) { const net = networkOf(r.referrerHost, r.utmSource); by.set(net, (by.get(net) ?? new Set()).add(`${r.day}:${r.visitor}`)); }
  return Array.from(by, ([network, v]) => ({ network, visitors: v.size })).sort((a, b) => b.visitors - a.visitors);
}

export function networkOf(host: string | null, utmSource: string | null): string {
  const s = `${utmSource ?? ''} ${host ?? ''}`.toLowerCase();
  if (/linkedin|lnkd\.in/.test(s)) return 'LinkedIn';
  if (/instagram/.test(s)) return 'Instagram';
  if (/facebook|fb\.com/.test(s)) return 'Facebook';
  if (/twitter|t\.co\b|\bx\.com|^x /.test(s)) return 'X';
  if (/youtube|youtu\.be/.test(s)) return 'YouTube';
  if (/whatsapp|wa\.me/.test(s)) return 'WhatsApp';
  if (/reddit/.test(s)) return 'Reddit';
  return host ?? utmSource ?? 'Other';
}
