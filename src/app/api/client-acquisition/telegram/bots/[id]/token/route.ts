import { NextRequest } from 'next/server';
import { replaceToken } from '@/lib/telegram/bots';
import { requireContentAccessRoute, readBody } from '@/lib/telegram/http';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

/** POST { token }: replaces the token of the SAME bot (for example after revoking it in BotFather). */
export const POST = (req: NextRequest, { params }: { params: Promise<{ id: string }> }) => requireContentAccessRoute(req, 'channel.manage', async ({ orgId, userId }) => ({ bot: await replaceToken(orgId, userId, (await params).id, (await readBody(req)).token) }), { limit: 6 });
