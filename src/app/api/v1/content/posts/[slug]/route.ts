import { NextRequest } from 'next/server';
import { contentEndpoint, methodNotAllowed, notFound } from '@/lib/content/handler';
import { businessName, getPostBySlug } from '@/lib/content/queries';

export const dynamic = 'force-dynamic';

/** GET /api/v1/content/posts/{slug} : one published article, looked up inside the key's organization only. */
export const GET = (req: NextRequest, ctx: { params: Promise<{ slug: string }> }) => contentEndpoint(req, async (c) => {
  const { slug } = await ctx.params;
  const post = await getPostBySlug(c.orgId, slug, await businessName(c.orgId));
  return post ? { body: { data: post } } : notFound();
});
export const POST = methodNotAllowed, PUT = methodNotAllowed, PATCH = methodNotAllowed, DELETE = methodNotAllowed;
