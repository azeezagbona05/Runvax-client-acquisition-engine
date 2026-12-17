import { NextRequest, NextResponse } from 'next/server';
import { verifyWebhookSignature } from '@/lib/paystack';
import { eventKeyFor, recordEvent, type ProviderEvent } from '@/lib/billing/events';
import { processPaymentEvent } from '@/lib/billing/process';

export const dynamic = 'force-dynamic';

// Paystack sends events here. Set this URL in:
// Paystack Dashboard → Settings → API Keys & Webhooks → Webhook URL
// URL: https://YOUR-DOMAIN/api/payments/webhook
//
// Flow: verify signature → record the event (unique per provider event, so replays are no-ops) → apply it once.
// A failure while applying returns 500 so Paystack retries; the event stays in the inbox either way.

const MAX_BODY = 256 * 1024;
const str = (v: unknown): string => (typeof v === 'string' || typeof v === 'number' ? String(v) : '');

export async function POST(req: NextRequest) {
  const signature = req.headers.get('x-paystack-signature') ?? '';
  const rawBody = await req.text();
  if (rawBody.length > MAX_BODY) return NextResponse.json({ error: 'Too large' }, { status: 413 });

  if (!verifyWebhookSignature(rawBody, signature)) {
    console.warn('[webhook] Rejected: invalid signature');
    return NextResponse.json({ error: 'Invalid signature' }, { status: 401 });
  }

  let event: ProviderEvent;
  try {
    const parsed = JSON.parse(rawBody);
    if (!parsed || typeof parsed.event !== 'string' || typeof parsed.data !== 'object' || parsed.data === null) throw new Error('shape');
    event = { event: parsed.event, data: parsed.data };
  } catch {
    return NextResponse.json({ error: 'Invalid body' }, { status: 400 });
  }

  const d = event.data;
  try {
    const { row, duplicate } = await recordEvent({
      eventKey: eventKeyFor(event, rawBody), eventType: event.event, payload: event, source: 'webhook',
      reference: str(d.reference) || null,
    });
    if (duplicate && ['processed', 'ignored', 'dead'].includes(row.status)) return NextResponse.json({ ok: true, duplicate: true });

    const r = await processPaymentEvent(row.id);
    if (r.outcome === 'failed') return NextResponse.json({ ok: false, retry: true }, { status: 500 });
    return NextResponse.json({ ok: true, outcome: r.outcome });
  } catch (err) {
    console.error('[webhook] could not record/process event:', err instanceof Error ? err.message : err);
    return NextResponse.json({ ok: false, retry: true }, { status: 500 });
  }
}
