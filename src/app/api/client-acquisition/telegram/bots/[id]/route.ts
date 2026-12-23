import { NextRequest } from 'next/server';
import { botHealth, disconnectBot, listBots, updateBot } from '@/lib/telegram/bots';
import { requireContentAccessRoute, readBody } from '@/lib/telegram/http';

export const dynamic = 'force-dynamic';
type P = { params: Promise<{ id: string }> };

/** One bot, with Telegram's own view of the webhook (pending updates, last delivery error) when ?health=1. */
export const GET = (req: NextRequest, { params }: P) => requireContentAccessRoute(req, 'channel.read', async ({ orgId }) => {
  const { id } = await params; const bot = (await listBots(orgId)).find((b) => b.id === id);
  if (!bot) return Promise.reject(new (await import('@/lib/telegram/bots')).TgError(404, 'Bot not found.'));
  return { bot, ...(req.nextUrl.searchParams.get('health') ? { health: await botHealth(orgId, id) } : {}) };
}, { limit: 60 });

/** PATCH { name?, assignedAgentId?, config? } */
export const PATCH = (req: NextRequest, { params }: P) => requireContentAccessRoute(req, 'channel.manage', async ({ orgId, userId }) => ({ bot: await updateBot(orgId, userId, (await params).id, await readBody(req)) }), { limit: 30 });

/** DELETE: switches the bot off at Telegram, wipes the token and frees the bot. History stays. */
export const DELETE = (req: NextRequest, { params }: P) => requireContentAccessRoute(req, 'channel.manage', async ({ orgId, userId }) => disconnectBot(orgId, userId, (await params).id), { limit: 10 });
