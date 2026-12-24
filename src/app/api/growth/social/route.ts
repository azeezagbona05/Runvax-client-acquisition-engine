import { NextRequest } from 'next/server';
import { prisma } from '@/lib/prisma';
import { rateLimit } from '@/lib/rateLimiter';
import { getAllPosts } from '@/lib/blog';
import { adminRoute, audit, daysParam, fail, json, readBody, str } from '@/lib/growth/api';
import { section } from '@/lib/growth/metrics';
import { draftSocial, LIMITS, postLength, SOCIAL_CHANNELS, socialTraffic, type SocialChannel } from '@/lib/growth/social';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;
const isChannel = (v: unknown): v is SocialChannel => SOCIAL_CHANNELS.includes(v as SocialChannel);

export async function GET(req: NextRequest) {
  return adminRoute(async () => {
    const traffic = await section(() => socialTraffic(daysParam(req)));
    let posts: unknown[] = []; let tableMissing = false;
    try { posts = await prisma.growthSocialPost.findMany({ orderBy: { updatedAt: 'desc' }, take: 100 }); }
    catch (e) { if ((e as { code?: string }).code !== 'P2021') throw e; tableMissing = true; }
    return json({ traffic, posts, tableMissing, articles: getAllPosts().slice(0, 200).map((p) => ({ slug: p.slug, title: p.title })), limits: LIMITS, openai: !!process.env.OPENAI_API_KEY });
  });
}

export async function POST(req: NextRequest) {
  return adminRoute(async (admin) => {
    const b = await readBody(req);
    if (b.action === 'draft') {
      if (!process.env.OPENAI_API_KEY) return fail('OPENAI_API_KEY is not set.', 409);
      if (!isChannel(b.channel)) return fail('Choose a network.');
      if (!rateLimit(`growth-social:${admin.email}`, { maxRequests: 30, windowMs: 3_600_000 }).ok) return fail('Too many drafts this hour.', 429);
      const slug = str(b.slug, 120);
      const d = await draftSocial(slug, b.channel);
      await prisma.growthSocialPost.create({ data: { channel: b.channel, body: d.body, link: d.link.slice(0, 400), sourceSlug: slug } });
      return json({ ok: true });
    }
    const id = str(b.id, 40);
    const row = id ? await prisma.growthSocialPost.findUnique({ where: { id } }) : null;
    if (!row) return fail('That post no longer exists.', 404);
    if (b.action === 'save') {
      if (row.status === 'posted') return fail('It is already marked as posted.', 409);
      const body = str(b.body, 3000);
      if (!body) return fail('The post is empty.');
      await prisma.growthSocialPost.update({ where: { id }, data: { body, status: 'draft' } });
      return json({ ok: true });
    }
    if (b.action === 'ready') {
      const limit = isChannel(row.channel) ? LIMITS[row.channel] : 3000;
      if (postLength(row.channel, row.body, row.link) > limit) return fail(`Too long for this network: keep it under ${limit} characters including the link.`, 409);
      await prisma.growthSocialPost.update({ where: { id }, data: { status: 'ready' } });
      return json({ ok: true });
    }
    if (b.action === 'posted') {
      const url = str(b.url, 400);
      if (url && !/^https:\/\//i.test(url)) return fail('The post address must start with https://');
      await prisma.growthSocialPost.update({ where: { id }, data: { status: 'posted', postedAt: new Date(), postedUrl: url || null } });
      return json({ ok: true });
    }
    if (b.action === 'remove') {
      await prisma.growthSocialPost.delete({ where: { id } });
      await audit(admin.email, 'growth_social', 'Social post removed', `${row.channel}: ${row.body.slice(0, 120)}`);
      return json({ ok: true });
    }
    return fail('Unknown action.');
  });
}
