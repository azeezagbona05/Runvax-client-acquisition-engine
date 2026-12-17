import { NextRequest, NextResponse } from 'next/server';
import { requireVerifiedUser } from '@/lib/requireUser';
import { acceptInvitation } from '@/lib/org/invitations';
import { ORG_COOKIE } from '@/lib/org/context';

export const dynamic = 'force-dynamic';

/** Accept an invitation with the emailed token. Body: { token }. Must be signed in as the invited (verified) address. */
export async function POST(req: NextRequest) {
  const auth = await requireVerifiedUser(req);
  if (!auth.ok) return auth.response;
  const { token } = (await req.json().catch(() => ({}))) as { token?: string };
  if (!token || typeof token !== 'string' || token.length > 100) return NextResponse.json({ error: 'token required' }, { status: 400 });
  const r = await acceptInvitation({ userId: auth.userId, token });
  if (!r.ok) return NextResponse.json({ error: r.message, code: r.code }, { status: r.code === 'NOT_FOUND' ? 404 : r.code === 'EMAIL_MISMATCH' ? 403 : 410 });
  const res = NextResponse.json({ ok: true, orgId: r.orgId, role: r.role });
  res.cookies.set(ORG_COOKIE, r.orgId, { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', path: '/', maxAge: 60 * 60 * 24 * 365 });
  return res;
}
