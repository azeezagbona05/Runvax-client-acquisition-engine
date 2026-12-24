import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/adminAuth';
import { getUserDetail } from '@/lib/adminConsole/users';

export const dynamic = 'force-dynamic';

/** One user's detail (memberships, billing, credits, agents, usage, security, timeline). Admin only; no secrets. */
export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  const admin = await requireAdmin();
  if (!admin.ok) return admin.response;
  try {
    const d = await getUserDetail(params.id);
    return d ? NextResponse.json(d) : NextResponse.json({ error: 'Not found' }, { status: 404 });
  } catch (e) {
    console.error('[admin user detail]', e);
    return NextResponse.json({ error: 'Could not load the user.' }, { status: 500 });
  }
}
