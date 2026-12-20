import { NextRequest, NextResponse } from 'next/server';
import { verifyUnsub } from '@/lib/crm/automation/optout';
import { setEmailOptOut } from '@/lib/crm/automation/optout';
import { prisma } from '@/lib/prisma';

export const dynamic = 'force-dynamic';
const page = (title: string, body: string, status = 200, form = '') => new NextResponse(
  `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${title}</title></head><body style="margin:0;background:#eef1f6;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif"><div style="max-width:460px;margin:15vh auto;padding:36px 32px;background:#fff;border-radius:18px;text-align:center"><h1 style="margin:0 0 12px;font-size:22px;color:#0f172a">${title}</h1><p style="margin:0 0 18px;font-size:15px;line-height:1.65;color:#475569">${body}</p>${form}</div></body></html>`,
  { status, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } });

const params = (req: NextRequest) => ({ o: req.nextUrl.searchParams.get('o') ?? '', c: req.nextUrl.searchParams.get('c') ?? '', t: req.nextUrl.searchParams.get('t') ?? '' });
const BAD = () => page('This link is not valid', 'It may be incomplete or out of date. Reply to the email and ask to be removed, and the business will do it.', 400);

/** The link in the email footer only shows a confirmation page: mail scanners that open links must not unsubscribe people by accident. */
export async function GET(req: NextRequest) {
  const { o, c, t } = params(req);
  if (!o || !c || !t || !verifyUnsub(o, c, t)) return BAD();
  const org = await prisma.organization.findUnique({ where: { id: o }, select: { name: true } });
  const q = `o=${encodeURIComponent(o)}&c=${encodeURIComponent(c)}&t=${encodeURIComponent(t)}`;
  return page('Stop these emails?', `You will no longer get automated emails from ${(org?.name ?? 'this business').replace(/[<>&"]/g, '')}.`, 200, `<form method="POST" action="/api/unsubscribe/crm?${q}"><button style="background:#111827;color:#fff;border:0;border-radius:10px;padding:12px 22px;font-size:15px;cursor:pointer">Unsubscribe</button></form>`);
}
/** One-click (RFC 8058) and the confirmation button both land here. */
export async function POST(req: NextRequest) {
  const { o, c, t } = params(req);
  if (!o || !c || !t || !verifyUnsub(o, c, t)) return BAD();
  await setEmailOptOut(o, c, true, null, 'link').catch((e) => console.error('[crm-unsubscribe]', e));
  return page("You're unsubscribed", 'You will not get any more automated emails from this business.');
}
