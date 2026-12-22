import { NextRequest, NextResponse } from 'next/server';
import { requireContentAccess } from '@/lib/content/access';
import { revokeKey, rotateKey } from '@/lib/content/keys';

export const dynamic = 'force-dynamic';
type Ctx = { params: Promise<{ id: string }> };

/** DELETE : revokes the key; it stops working on the next request. */
export async function DELETE(req: NextRequest, ctx: Ctx) {
  const a = await requireContentAccess(req, 'apikey.manage'); if (!a.ok) return a.response;
  const { id } = await ctx.params;
  return (await revokeKey(a.orgId, id, a.userId)) ? NextResponse.json({ ok: true }) : NextResponse.json({ error: 'Key not found.' }, { status: 404 });
}

/** POST : rotates the key. The old key stops working at once and the new key is shown once. */
export async function POST(req: NextRequest, ctx: Ctx) {
  const a = await requireContentAccess(req, 'apikey.manage'); if (!a.ok) return a.response;
  const { id } = await ctx.params;
  const r = await rotateKey(a.orgId, id, a.userId);
  return r ? NextResponse.json({ id: r.id, key: r.key, notice: 'The old key no longer works. Copy this new key now; it cannot be shown again.' }, { headers: { 'Cache-Control': 'no-store' } }) : NextResponse.json({ error: 'Key not found.' }, { status: 404 });
}
