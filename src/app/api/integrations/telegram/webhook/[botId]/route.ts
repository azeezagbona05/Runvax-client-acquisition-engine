import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { rateLimit } from '@/lib/rateLimiter';
import { redactTokens, secretMatches } from '@/lib/telegram/bots';
import { drainChat, ingest, parseUpdate } from '@/lib/telegram/inbox';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;
const MAX_BODY = 64 * 1024;

/**
 * Telegram calls this for every update to a connected bot. The bot (and so the organization) is looked up on the server from the
 * address; the secret token must match; the delivery is written to the inbox first (a repeat of the same update_id is dropped);
 * and the answer is 200 whatever happens while working it, because anything unfinished stays in the inbox for the sweep to retry.
 */
export async function POST(req: NextRequest, ctx: { params: Promise<{ botId: string }> }) {
  const { botId } = await ctx.params;
  if (!/^[a-z0-9]{10,40}$/i.test(botId)) return NextResponse.json({ ok: false }, { status: 404 });
  const bot = await prisma.telegramBot.findUnique({ where: { id: botId } });
  if (!bot || bot.deletedAt || !['active', 'error'].includes(bot.status)) return NextResponse.json({ ok: false }, { status: 404 });
  if (!secretMatches(bot, req.headers.get('x-telegram-bot-api-secret-token') ?? '')) return NextResponse.json({ ok: false }, { status: 401 });
  if (Number(req.headers.get('content-length') ?? 0) > MAX_BODY) return NextResponse.json({ ok: false }, { status: 413 });
  if (!rateLimit(`tgwh:${bot.id}`, { maxRequests: 600, windowMs: 60_000 }).ok) return NextResponse.json({ ok: true });
  const text = await req.text(); if (text.length > MAX_BODY) return NextResponse.json({ ok: false }, { status: 413 });
  let raw: unknown; try { raw = JSON.parse(text); } catch { return NextResponse.json({ ok: false }, { status: 400 }); }
  const parsed = parseUpdate(raw); if (!parsed) return NextResponse.json({ ok: false }, { status: 400 });
  try {
    const stored = await ingest(bot, parsed);
    await prisma.telegramBot.update({ where: { id: bot.id }, data: { lastWebhookAt: new Date() } }).catch(() => null);
    if (!stored.duplicate && stored.chatId) await drainChat(bot.id, stored.chatId);
  } catch (e) { console.error('[telegram-webhook]', e instanceof Error ? redactTokens(e.message).slice(0, 160) : 'error'); }
  return NextResponse.json({ ok: true });
}
