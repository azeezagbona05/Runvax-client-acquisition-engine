import { NextRequest, NextResponse } from 'next/server';
import { verifyTransaction } from '@/lib/paystack';
import { recordEvent } from '@/lib/billing/events';
import { processPaymentEvent } from '@/lib/billing/process';

export const dynamic = 'force-dynamic';

// Paystack redirects the browser here after payment: /api/payments/verify?reference=xxx
// This URL is public and replayable, so it never writes a plan itself. It asks Paystack whether the charge really succeeded, then hands it to
// the same event inbox the webhook uses (same key), so the webhook and this redirect can never both apply the charge, and replaying the URL does nothing.

const REF = /^[A-Za-z0-9_.=-]{6,120}$/;

export async function GET(req: NextRequest) {
  const reference = req.nextUrl.searchParams.get('reference') ?? '';
  const go = (path: string) => NextResponse.redirect(new URL(path, req.url));
  if (!reference) return go('/pricing?error=missing_reference');
  if (!REF.test(reference)) return go('/pricing?error=invalid_reference');

  try {
    const tx = await verifyTransaction(reference);
    if (tx.status !== 'success' || tx.reference !== reference) return go('/pricing?error=payment_failed');

    const event = { event: 'charge.success', data: { ...tx } as unknown as Record<string, unknown> };
    const { row } = await recordEvent({ eventKey: `charge.success::${reference}`, eventType: 'charge.success', payload: event, source: 'verify', reference });
    const r = await processPaymentEvent(row.id);
    if ((tx.metadata as { kind?: string } | undefined)?.kind === 'business') {
      const done = r.outcome === 'processed' || r.outcome === 'busy';
      return go(`/client-acquisition/settings/billing?payment=${done ? 'success' : 'review'}`);
    }

    if (r.outcome === 'processed') return go('/dashboard?upgraded=1');
    if (r.outcome === 'ignored') return go(`/pricing?error=${encodeURIComponent(r.note ?? 'not_applied')}`);
    // busy = the webhook is applying it right now; the plan will be active momentarily.
    if (r.outcome === 'busy') return go('/dashboard?upgraded=1');
    return go('/pricing?error=verify_failed');
  } catch (err) {
    console.error('Payment verify error:', err instanceof Error ? err.message : err);
    return go('/pricing?error=verify_failed');
  }
}
