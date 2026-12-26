import { NextRequest } from 'next/server';
import { publicFeed, publicNotFound } from '@/lib/content/publicFeed';
import { businessName, getPostBySlug } from '@/lib/content/queries';

export const dynamic = 'force-dynamic';

/** GET /api/public/blog/{siteId}/posts/{slug} : one published article. */
export async function GET(req: NextRequest, ctx: { params: Promise<{ siteId: string; slug: string }> }) {
  const { siteId, slug } = await ctx.params;
  return publicFeed(req, siteId, async (orgId) => {
    const post = await getPostBySlug(orgId, slug, await businessName(orgId));
    return post ? { data: post } : publicNotFound();
  });
}
