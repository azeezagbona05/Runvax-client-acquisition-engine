import { NextRequest, NextResponse } from 'next/server';
import { publicFeed } from '@/lib/content/publicFeed';
import { businessName, listPosts, parseList } from '@/lib/content/queries';

export const dynamic = 'force-dynamic';

/** GET /api/public/blog/{siteId}/posts?page=&limit=&category=&tag= : published articles, without their bodies. */
export async function GET(req: NextRequest, ctx: { params: Promise<{ siteId: string }> }) {
  const { siteId } = await ctx.params;
  return publicFeed(req, siteId, async (orgId) => {
    const p = parseList(new URL(req.url).searchParams);
    if ('error' in p) return NextResponse.json({ error: { code: 'invalid_request', message: p.error } }, { status: 400, headers: { 'Access-Control-Allow-Origin': '*' } });
    const out = await listPosts(orgId, p, await businessName(orgId));
    return { ...out, data: out.data.map(({ content_html: _h, content_markdown: _m, ...rest }) => rest) };
  });
}
