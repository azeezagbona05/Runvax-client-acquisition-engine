import { NextRequest } from 'next/server';
import { verifyToken } from '@/lib/telegram/bots';
import { requireContentAccessRoute, readBody } from '@/lib/telegram/http';

export const dynamic = 'force-dynamic';

/** POST { token }: asks Telegram who the token belongs to. Saves nothing. */
export const POST = (req: NextRequest) => requireContentAccessRoute(req, 'channel.manage', async ({ orgId }) => verifyToken(orgId, (await readBody(req)).token), { limit: 15 });
