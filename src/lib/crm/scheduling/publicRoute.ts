import { NextRequest, NextResponse } from 'next/server';
import { getIp } from '@/lib/rateLimiter';
import { sharedRateLimit } from '@/lib/sharedLimit';

const MAX_BODY = 6_000;
export const json = (status: number, body: object) => NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
export const NOT_FOUND = { ok: false, error: 'This page is not available.' };
const BUSY = { ok: false, error: 'Too many attempts. Please wait a few minutes and try again.' };

/** Reading free times: a limit per visitor. */
export async function mayRead(req: NextRequest) {
  return (await sharedRateLimit(`book-read:${getIp(req)}`, { maxRequests: 60, windowMs: 60_000 })).ok ? null : json(429, BUSY);
}
/** Booking, moving or cancelling: same site only, a small body, and few attempts per visitor. */
export async function readWrite(req: NextRequest): Promise<{ body: Record<string, unknown> } | { refuse: NextResponse }> {
  let same = false; try { same = new URL(req.headers.get('origin') ?? '').host === (req.headers.get('host') ?? ''); } catch { /* no origin */ }
  if (!same) return { refuse: json(403, { ok: false, error: 'Not allowed.' }) };
  if (!(await sharedRateLimit(`book-write:${getIp(req)}`, { maxRequests: 12, windowMs: 10 * 60_000 })).ok) return { refuse: json(429, BUSY) };
  const text = await req.text().catch(() => '');
  if (text.length > MAX_BODY) return { refuse: json(413, { ok: false, error: 'That is too much text.' }) };
  try { const b = JSON.parse(text); if (b && typeof b === 'object' && !Array.isArray(b)) return { body: b as Record<string, unknown> }; } catch { /* below */ }
  return { refuse: json(400, { ok: false, error: 'Please check your details and try again.' }) };
}
export async function guarded(run: () => Promise<NextResponse>): Promise<NextResponse> {
  try { return await run(); } catch (e) { console.error('[booking-page]', e instanceof Error ? e.message.slice(0, 160) : 'error'); return json(500, { ok: false, error: 'Something went wrong. Please try again, or contact us directly.' }); }
}
