import { NextRequest, NextResponse } from 'next/server';
import { requireContentAccess } from '@/lib/content/access';
import { presentDelivery, sendTest } from '@/lib/content/webhooks';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

/** POST : sends a "webhook.test" message now and returns how the endpoint answered. */
export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const a = await requireContentAccess(req, 'content.keys'); if (!a.ok) return a.response;
  const { id } = await ctx.params;
  const d = await sendTest(a.orgId, id, a.userId);
  return d ? NextResponse.json({ delivery: presentDelivery(d) }) : NextResponse.json({ error: 'Webhook not found.' }, { status: 404 });
}
