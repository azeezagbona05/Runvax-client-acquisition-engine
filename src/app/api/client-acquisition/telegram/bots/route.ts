import { NextRequest } from 'next/server';
import { connectBot, listAssignableAgents, listBots } from '@/lib/telegram/bots';
import { requireContentAccessRoute, readBody } from '@/lib/telegram/http';

export const dynamic = 'force-dynamic';

/** The organization's Telegram bots (never tokens) and the agents a bot can be assigned to. */
export const GET = (req: NextRequest) => requireContentAccessRoute(req, 'channel.read', async ({ orgId }) => ({ bots: await listBots(orgId), agents: await listAssignableAgents(orgId) }));

/** POST { token, name?, assignedAgentId?, config? }: verifies the token with Telegram and saves the bot as pending. Nothing goes live until it is activated. */
export const POST = (req: NextRequest) => requireContentAccessRoute(req, 'channel.manage', async ({ orgId, userId }) => connectBot(orgId, userId, await readBody(req)), { limit: 10, status: 201 });
