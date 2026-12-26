import { NextRequest, NextResponse } from 'next/server';
import { requireContentAccess } from '@/lib/content/access';
import { disconnect, nudge } from '@/lib/content/connections';

export const dynamic = 'force-dynamic';

/** POST : ask the website to sync now. */
export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const a = await requireContentAccess(req, 'content.publish'); if (!a.ok) return a.response;
  const r = await nudge(a.orgId, (await ctx.params).id, a.userId);
  if (r === 'not_found') return NextResponse.json({ error: 'Website not found.' }, { status: 404 });
  return r === 'sent' ? NextResponse.json({ ok: true }) : NextResponse.json({ error: 'The website could not be reached. It will still sync on its own schedule.' }, { status: 409 });
}
export async function DELETE(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const a = await requireContentAccess(req, 'apikey.manage'); if (!a.ok) return a.response;
  return (await disconnect(a.orgId, (await ctx.params).id, a.userId)) ? NextResponse.json({ ok: true }) : NextResponse.json({ error: 'Website not found.' }, { status: 404 });
}
