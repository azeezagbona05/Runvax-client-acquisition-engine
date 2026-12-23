import { NextRequest } from 'next/server';
import { activateBot } from '@/lib/telegram/bots';
import { requireContentAccessRoute, readBody } from '@/lib/telegram/http';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

/** POST { takeOverLegacy? }: registers and verifies the webhook. Also the repair action for a bot in error. */
export const POST = (req: NextRequest, { params }: { params: Promise<{ id: string }> }) => requireContentAccessRoute(req, 'channel.manage', async ({ orgId, userId }) => {
  const b = await readBody(req); return { bot: await activateBot(orgId, userId, (await params).id, { takeOverLegacy: b.takeOverLegacy === true }) };
}, { limit: 10 });
