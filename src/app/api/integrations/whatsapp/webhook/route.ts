import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { signatureOk } from '@/lib/waWebhook';
import { ingest, parsePayload, workStored } from '@/lib/whatsapp/inbox';
import { metaConfigStatus, redactMeta } from '@/lib/whatsapp/graph';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;
const MAX_BODY = 2 * 1024 * 1024;

const same = (a: string, b: string) => { const h = (s: string) => crypto.createHash('sha256').update(s).digest(); return crypto.timingSafeEqual(h(a), h(b)); };

/** Meta's one-time check when RUNVAX's webhook URL is registered in the Meta app: echo the challenge only for the right token. */
export async function GET(req: NextRequest) {
  const q = req.nextUrl.searchParams; const want = metaConfigStatus().config?.verifyToken ?? process.env.META_WEBHOOK_VERIFY_TOKEN?.trim() ?? '';
  const given = q.get('hub.verify_token') ?? ''; const challenge = q.get('hub.challenge');
  if (want && q.get('hub.mode') === 'subscribe' && challenge && same(want, given)) return new NextResponse(challenge, { status: 200, headers: { 'Content-Type': 'text/plain' } });
  return new NextResponse('Forbidden', { status: 403 });
}

/**
 * Every WhatsApp event for every connected number arrives here. The body is checked against Meta's signature (the RUNVAX app secret) before it is read as data;
 * every event is written to the inbox before anything is worked; and the answer is 200 only once that write has succeeded, so Meta retries anything we could not store.
 * The organization is never taken from the request: it is found from the phone number id in the event, and checked against the account id.
 */
export async function POST(req: NextRequest) {
  const secret = metaConfigStatus().config?.appSecret ?? process.env.META_APP_SECRET?.trim();
  if (!secret) return NextResponse.json({ ok: false }, { status: 503 });
  if (Number(req.headers.get('content-length') ?? 0) > MAX_BODY) return NextResponse.json({ ok: false }, { status: 413 });
  const raw = await req.text(); if (raw.length > MAX_BODY) return NextResponse.json({ ok: false }, { status: 413 });
  if (!signatureOk(raw, req.headers.get('x-hub-signature-256'), secret)) return NextResponse.json({ ok: false }, { status: 403 });
  let body: unknown; try { body = JSON.parse(raw); } catch { return NextResponse.json({ ok: false }, { status: 400 }); }
  const parsed = parsePayload(body); if (!parsed) return NextResponse.json({ ok: false }, { status: 400 });
  let stored;
  try {
    stored = await ingest(parsed.items);
    if (parsed.wabaIds.length) await prisma.whatsAppConnection.updateMany({ where: { liveKey: { in: parsed.wabaIds } }, data: { lastWebhookAt: new Date() } }).catch(() => null);
  } catch (e) { console.error('[whatsapp-webhook] could not store events:', redactMeta(e instanceof Error ? e.message : 'error').slice(0, 160)); return NextResponse.json({ ok: false }, { status: 500 }); }
  try { await workStored(stored); } catch (e) { console.error('[whatsapp-webhook]', redactMeta(e instanceof Error ? e.message : 'error').slice(0, 160)); }
  return NextResponse.json({ ok: true });
}
