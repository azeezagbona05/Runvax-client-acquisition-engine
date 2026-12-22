import { NextRequest, NextResponse } from 'next/server';
import { requireContentAccess } from '@/lib/content/access';
import { retryDelivery } from '@/lib/content/webhooks';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

/** POST : sends a message that gave up once more, with the same event id. */
export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string; deliveryId: string }> }) {
  const a = await requireContentAccess(req, 'content.keys'); if (!a.ok) return a.response;
  const { id, deliveryId } = await ctx.params;
  const r = await retryDelivery(a.orgId, id, deliveryId, a.userId);
  if (r === 'ok') return NextResponse.json({ ok: true });
  return NextResponse.json({ error: r === 'not_found' ? 'Message not found.' : r === 'not_dead' ? 'Only messages that gave up can be retried.' : 'Turn the webhook back on first.' }, { status: r === 'not_found' ? 404 : 409 });
}
