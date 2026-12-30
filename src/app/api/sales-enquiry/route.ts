import { sharedRateLimit } from '@/lib/sharedLimit';
import { NextResponse } from 'next/server';
import { createTransporter } from '@/lib/email';
import { getIp } from '@/lib/rateLimiter';

export const dynamic = 'force-dynamic';

const FIELDS = [
  ['name', 'Name', 160], ['email', 'Email', 160], ['company', 'Company', 160], ['phone', 'Phone', 60],
  ['organisations', 'Businesses', 12], ['teamSize', 'Team size', 12], ['goal', 'Goal', 2000], ['requirements', 'Requirements', 2000],
] as const;
const sent = new Map<string, number>(); // a repeat of the same enquiry within 10 minutes is not sent twice (per server instance)

const fail = (error: string, status: number) => NextResponse.json({ error }, { status });

export async function POST(req: Request) {
  if (!(await sharedRateLimit(`sales:${getIp(req)}`, { maxRequests: 5, windowMs: 60 * 60_000 })).ok) return fail('Too many enquiries from here. Please try again later.', 429);
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body !== 'object') return fail('Invalid request.', 400);
  if (body.website) return NextResponse.json({ ok: true }); // filled only by bots

  const v = Object.fromEntries(FIELDS.map(([k, , max]) => [k, typeof body[k] === 'string' ? (body[k] as string).trim().slice(0, max) : ''])) as Record<(typeof FIELDS)[number][0], string>;
  if (FIELDS.some(([k]) => k !== 'requirements' && !v[k])) return fail('Please fill in every required field.', 400);
  if (!/^[^\s@<>",;]+@[^\s@<>",;]+\.[^\s@<>",;]+$/.test(v.email)) return fail('Please enter a valid email address.', 400);

  const key = JSON.stringify(v);
  if (Date.now() - (sent.get(key) ?? 0) < 10 * 60_000) return NextResponse.json({ ok: true });
  sent.set(key, Date.now());

  try {
    await createTransporter().sendMail({
      from: `"RUNVAX website" <${process.env.SMTP_FROM ?? process.env.SMTP_USER}>`,
      to: process.env.SALES_EMAIL || 'info@runvax.com',
      replyTo: v.email,
      subject: `Sales enquiry: ${v.company.replace(/\s+/g, ' ')}`,
      text: FIELDS.map(([k, label]) => `${label}: ${v[k] || '-'}`).join('\n'),
    });
  } catch (e) {
    sent.delete(key);
    console.error('[sales-enquiry] not sent:', e instanceof Error ? e.message.slice(0, 200) : 'error');
    return fail('We could not send your enquiry.', 502);
  }
  return NextResponse.json({ ok: true });
}
