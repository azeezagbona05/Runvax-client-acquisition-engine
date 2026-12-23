import { NextRequest, NextResponse } from 'next/server';
import { requireContentAccess } from '@/lib/content/access';
import { rotateSecret } from '@/lib/content/webhooks';

export const dynamic = 'force-dynamic';

/** POST : a new signing secret, shown once. The old one keeps signing for 24 hours so the switch loses no messages. */
export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const a = await requireContentAccess(req, 'content.keys'); if (!a.ok) return a.response;
  const { id } = await ctx.params;
  const r = await rotateSecret(a.orgId, id, a.userId);
  return r ? NextResponse.json({ secret: r.secret, notice: 'Copy the new secret now. The old one also signs for 24 hours, so you can switch without missing messages.' }, { headers: { 'Cache-Control': 'no-store' } }) : NextResponse.json({ error: 'Webhook not found.' }, { status: 404 });
}
