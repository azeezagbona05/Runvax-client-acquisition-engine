import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/adminAuth';
import { clampWindow, getOverview } from '@/lib/adminConsole/overview';

export const dynamic = 'force-dynamic';

/** Platform-wide Overview numbers. Admin only; `?days=7|30|90`. */
export async function GET(req: NextRequest) {
  const admin = await requireAdmin();
  if (!admin.ok) return admin.response;
  const days = clampWindow(new URL(req.url).searchParams.get('days'));
  try {
    return NextResponse.json(await getOverview(days));
  } catch (e) {
    console.error('[admin overview]', e);
    return NextResponse.json({ error: 'Could not load the overview.' }, { status: 500 });
  }
}
