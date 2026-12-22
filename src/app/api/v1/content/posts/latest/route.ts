import { NextRequest } from 'next/server';
import { badRequest, contentEndpoint, methodNotAllowed } from '@/lib/content/handler';
import { businessName, listPosts, parseList } from '@/lib/content/queries';

export const dynamic = 'force-dynamic';

/** GET /api/v1/content/posts/latest : the newest published articles (default 5, newest first). */
export const GET = (req: NextRequest) => contentEndpoint(req, async (c) => {
  const sp = new URL(req.url).searchParams;
  if (!sp.get('limit')) sp.set('limit', '5');
  sp.set('sort', 'newest'); sp.delete('page');
  const p = parseList(sp);
  if ('error' in p) return badRequest(p.error);
  return { body: await listPosts(c.orgId, p, await businessName(c.orgId)) };
});
export const POST = methodNotAllowed, PUT = methodNotAllowed, PATCH = methodNotAllowed, DELETE = methodNotAllowed;
