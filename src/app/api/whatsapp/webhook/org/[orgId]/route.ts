import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { orgWaWebhookAuth } from '@/lib/org/integrations';
import { orgVerifyToken, parseInbound, signatureOk } from '@/lib/waWebhook';
import { ingestReply } from '@/lib/acqReplies';
import { phoneKey } from '@/lib/waPhoneKey';

export const dynamic = 'force-dynamic';

/** Meta's one-time check when an owner/admin registers the ORGANIZATION'S webhook URL in their Meta app. */
export async function GET(req: NextRequest, { params }: { params: { orgId: string } }) {
  const q = req.nextUrl.searchParams;
  if (q.get('hub.mode') === 'subscribe' && q.get('hub.verify_token') === orgVerifyToken(params.orgId) && q.get('hub.challenge')) {
    return new NextResponse(q.get('hub.challenge'), { status: 200, headers: { 'Content-Type': 'text/plain' } });
  }
  return new NextResponse('Forbidden', { status: 403 });
}

/**
 * Messages people send to the organization's WhatsApp number. Accepted only with a valid signature under THIS organization's Meta app secret,
 * and matched only against contacts of campaigns that sent from THIS organization's number, so a reply is filed on the right organization's contact
 * and can never attach to a personal-number campaign or another organization.
 */
export async function POST(req: NextRequest, { params }: { params: { orgId: string } }) {
  const raw = await req.text();
  const auth = await orgWaWebhookAuth(params.orgId).catch(() => null);
  if (!auth?.phoneNumberId) return new NextResponse('Not configured', { status: 403 });
  if (!signatureOk(raw, req.headers.get('x-hub-signature-256'), auth.appSecret)) return new NextResponse('Bad signature', { status: 403 });

  let payload: unknown;
  try { payload = JSON.parse(raw); } catch { return new NextResponse('ok', { status: 200 }); }
  const messages = parseInbound(payload, auth.phoneNumberId);
  if (messages.length) {
    const contacts = await prisma.leadWhatsApp.findMany({
      where: { sentAt: { not: null }, lead: { campaign: { orgId: params.orgId, waSenderKind: 'org' } } },
      select: { leadId: true, phone: true, userId: true }, orderBy: { sentAt: 'desc' }, take: 5000,
    });
    const byPhone = new Map<string, { leadId: string; userId: string }>();
    for (const c of contacts) if (!byPhone.has(phoneKey(c.phone))) byPhone.set(phoneKey(c.phone), { leadId: c.leadId, userId: c.userId });
    for (const m of messages) {
      const hit = byPhone.get(phoneKey(m.from));
      if (!hit) continue;
      await ingestReply({ userId: hit.userId, leadId: hit.leadId, text: m.text, subject: 'WhatsApp reply', source: 'whatsapp', messageId: `wa-${m.id}`, receivedAt: m.at }).catch(() => undefined);
    }
  }
  return new NextResponse('ok', { status: 200 });
}
