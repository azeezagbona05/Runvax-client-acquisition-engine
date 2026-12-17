import crypto from 'node:crypto';
import type { PaymentEvent } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { LOCK_MS, MAX_EVENT_ATTEMPTS } from './policy';

/**
 * The payment event inbox. Every provider event (and the post-checkout redirect) is written here BEFORE anything is applied.
 * The unique (provider, eventKey) makes a replay a no-op; `status` makes a failed event retryable instead of silently lost.
 */
export const PROVIDER = 'paystack';

export interface ProviderEvent { event: string; data: Record<string, unknown> }

const str = (v: unknown): string => (typeof v === 'string' || typeof v === 'number' ? String(v) : '');
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
export const sha = (s: string) => crypto.createHash('sha256').update(s).digest('hex');

/** Card authorisation details and the provider's request log never need to be stored. */
export function redactPayload<T>(payload: T): T {
  const strip = (v: unknown, depth: number): unknown => {
    if (depth > 6 || v === null || typeof v !== 'object') return v;
    if (Array.isArray(v)) return v.map((x) => strip(x, depth + 1));
    return Object.fromEntries(Object.entries(v as Record<string, unknown>).filter(([k]) => k !== 'authorization' && k !== 'log').map(([k, x]) => [k, strip(x, depth + 1)]));
  };
  return strip(payload, 0) as T;
}

/**
 * The key that identifies ONE logical provider event, so a redelivery (or the same charge seen by the webhook and by the checkout
 * redirect) lands on the same row.
 *   charge.*        the charge's own reference
 *   invoice.*       the invoice code
 *   refund.*        the refund reference plus its status (a later status is a new event)
 *   subscription.*  the subscription code plus a hash of the body (one subscription can be disabled more than once)
 *   anything else   a hash of the body
 * A provider retry resends the identical body, so a body hash never splits a redelivery.
 */
export function eventKeyFor(ev: ProviderEvent, rawBody: string): string {
  const d = obj(ev.data);
  const type = ev.event;
  const body = () => sha(rawBody).slice(0, 40);
  if (type.startsWith('charge.')) { const r = str(d.reference); if (r) return `${type}::${r}`; }
  if (type.startsWith('invoice.')) { const r = str(d.invoice_code); if (r) return `${type}::${r}`; }
  if (type.startsWith('refund.')) {
    const r = str(d.refund_reference) || str(d.id) || str(d.transaction_reference);
    if (r) return `${type}::${r}::${str(d.status)}`;
  }
  if (type.startsWith('subscription.')) { const r = str(d.subscription_code); if (r) return `${type}::${r}::${body()}`; }
  return `${type}::${body()}`;
}

const isDuplicate = (e: unknown) => (e as { code?: string })?.code === 'P2002';

export interface RecordInput {
  eventKey: string; eventType: string; payload: ProviderEvent;
  source: 'webhook' | 'verify' | 'replay'; reference?: string | null; userId?: string | null;
}

/** Writes the event, or returns the row that is already there. `duplicate` says which. */
export async function recordEvent(i: RecordInput): Promise<{ row: PaymentEvent; duplicate: boolean }> {
  try {
    const row = await prisma.paymentEvent.create({
      data: {
        provider: PROVIDER, eventKey: i.eventKey.slice(0, 190), eventType: i.eventType.slice(0, 48), source: i.source,
        reference: i.reference ? i.reference.slice(0, 191) : null, userId: i.userId ?? null, payload: redactPayload(i.payload) as object,
      },
    });
    return { row, duplicate: false };
  } catch (e) {
    if (!isDuplicate(e)) throw e;
    const row = await prisma.paymentEvent.findUnique({ where: { provider_eventKey: { provider: PROVIDER, eventKey: i.eventKey.slice(0, 190) } } });
    if (!row) throw e;
    return { row, duplicate: true };
  }
}

/**
 * Takes the event for processing. Exactly one caller can win: the update only matches an event that is waiting (received or failed)
 * or whose previous attempt's lock has run out. Returns false when it is processed, ignored, dead or being worked on.
 */
export async function claimEvent(id: string, now = new Date()): Promise<boolean> {
  const r = await prisma.paymentEvent.updateMany({
    where: {
      id, attempts: { lt: MAX_EVENT_ATTEMPTS },
      OR: [{ status: { in: ['received', 'failed'] } }, { status: 'processing', lockedUntil: { lt: now } }],
    },
    data: { status: 'processing', lockedUntil: new Date(now.getTime() + LOCK_MS), attempts: { increment: 1 } },
  });
  return r.count === 1;
}
