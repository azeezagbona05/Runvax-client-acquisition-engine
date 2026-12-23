import { NextRequest } from 'next/server';
import { contentEndpoint, methodNotAllowed } from '@/lib/content/handler';
import { publicSettings } from '@/lib/content/queries';

export const dynamic = 'force-dynamic';

/** GET /api/v1/content/settings : the few public facts a website needs (business name, page-size rules). Nothing internal. */
export const GET = (req: NextRequest) => contentEndpoint(req, async (c) => ({ body: { data: await publicSettings(c.orgId) } }));
export const POST = methodNotAllowed, PUT = methodNotAllowed, PATCH = methodNotAllowed, DELETE = methodNotAllowed;
