import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { requireVerifiedUser } from '@/lib/requireUser';
import { accountRole } from '@/lib/business/accounts';
import { businessBillingOn, naira } from '@/lib/business/rules';

export const dynamic = 'force-dynamic';
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** A printable receipt for a paid (or refunded) invoice of an account the caller belongs to. */
export async function GET(req: NextRequest, { params }: { params: { id: string } }) {
  if (!businessBillingOn()) return NextResponse.json({ error: 'Not available.' }, { status: 404 });
  const auth = await requireVerifiedUser(req);
  if (!auth.ok) return auth.response;
  const inv = await prisma.billingInvoice.findUnique({ where: { id: params.id }, include: { account: { select: { name: true } } } });
  if (!inv || !(await accountRole(auth.userId, inv.accountId)) || !inv.paidAt) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const rows: [string, string][] = [['Invoice number', inv.number], ['Business account', inv.account.name], ['Plan', `${inv.planName} (${inv.interval === 'year' ? 'annual' : 'monthly'})`], ['Amount', `${naira(inv.amountKobo)} ${inv.currency}`], ['Status', inv.status], ['Paid on', inv.paidAt.toISOString().slice(0, 10)], ['Payment reference', inv.reference]];
  const html = `<!doctype html><meta charset="utf-8"><title>Receipt ${esc(inv.number)}</title><body style="font-family:system-ui,sans-serif;max-width:560px;margin:40px auto;color:#111"><h1 style="color:#6d28d9">RUNVAX receipt</h1><table style="width:100%;border-collapse:collapse">${rows.map(([k, v]) => `<tr><th style="text-align:left;padding:8px 0;border-bottom:1px solid #eee">${k}</th><td style="text-align:right;border-bottom:1px solid #eee">${esc(v)}</td></tr>`).join('')}</table><p style="color:#666;font-size:13px">To save a copy, use your browser's Print command.</p>`;
  return new NextResponse(html, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'" } });
}
