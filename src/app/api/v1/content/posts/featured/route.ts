import { NextRequest } from 'next/server';
import { badRequest, contentEndpoint, methodNotAllowed } from '@/lib/content/handler';
import { businessName, listPosts, parseList } from '@/lib/content/queries';

export const dynamic = 'force-dynamic';

/** GET /api/v1/content/posts/featured : articles the organization marked as featured (same filters and pagination as /posts). */
export const GET = (req: NextRequest) => contentEndpoint(req, async (c) => {
  const p = parseList(new URL(req.url).searchParams);
  if ('error' in p) return badRequest(p.error);
  return { body: await listPosts(c.orgId, p, await businessName(c.orgId), { featured: true }) };
});
export const POST = methodNotAllowed, PUT = methodNotAllowed, PATCH = methodNotAllowed, DELETE = methodNotAllowed;
