import { NextRequest, NextResponse } from 'next/server';
import { requireContentAccess } from '@/lib/content/access';
import { deleteWebhook, presentWebhook, updateWebhook } from '@/lib/content/webhooks';

export const dynamic = 'force-dynamic';
type Ctx = { params: Promise<{ id: string }> };

/** PATCH { url?, events?, status?: 'active' | 'paused' } : turning a switched-off webhook back on clears its failure count. */
export async function PATCH(req: NextRequest, ctx: Ctx) {
  const a = await requireContentAccess(req, 'content.keys'); if (!a.ok) return a.response;
  const { id } = await ctx.params;
  const r = await updateWebhook(a.orgId, id, a.userId, await req.json().catch(() => ({})));
  return 'error' in r ? NextResponse.json({ error: r.error }, { status: r.status }) : NextResponse.json({ webhook: presentWebhook(r.webhook) });
}

export async function DELETE(req: NextRequest, ctx: Ctx) {
  const a = await requireContentAccess(req, 'content.keys'); if (!a.ok) return a.response;
  const { id } = await ctx.params;
  return (await deleteWebhook(a.orgId, id, a.userId)) ? NextResponse.json({ ok: true }) : NextResponse.json({ error: 'Webhook not found.' }, { status: 404 });
}
