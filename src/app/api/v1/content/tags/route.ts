import { NextRequest } from 'next/server';
import { contentEndpoint, methodNotAllowed } from '@/lib/content/handler';
import { listTags } from '@/lib/content/queries';

export const dynamic = 'force-dynamic';

/** GET /api/v1/content/tags : the organization's tags that have at least one published article. */
export const GET = (req: NextRequest) => contentEndpoint(req, async (c) => ({ body: { data: await listTags(c.orgId) } }));
export const POST = methodNotAllowed, PUT = methodNotAllowed, PATCH = methodNotAllowed, DELETE = methodNotAllowed;
