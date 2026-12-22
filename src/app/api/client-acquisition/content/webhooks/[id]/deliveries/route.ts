import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { requireContentAccess } from '@/lib/content/access';
import { presentDelivery } from '@/lib/content/webhooks';

export const dynamic = 'force-dynamic';

/** GET ?status=pending|delivered|dead : the last 50 messages for this webhook. */
export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const a = await requireContentAccess(req, 'webhook.manage'); if (!a.ok) return a.response;
  const { id } = await ctx.params; const status = req.nextUrl.searchParams.get('status');
  const hook = await prisma.contentWebhook.findFirst({ where: { id, orgId: a.orgId }, select: { id: true } });
  if (!hook) return NextResponse.json({ error: 'Webhook not found.' }, { status: 404 });
  const rows = await prisma.contentWebhookDelivery.findMany({ where: { webhookId: id, orgId: a.orgId, ...(status && ['pending', 'delivered', 'dead'].includes(status) ? { status } : {}) }, orderBy: { createdAt: 'desc' }, take: 50 });
  return NextResponse.json({ deliveries: rows.map(presentDelivery) });
}
