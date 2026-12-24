import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/adminAuth';
import { listAgents } from '@/lib/adminConsole/agents';

export const dynamic = 'force-dynamic';

/** Agent Registry: every agent across all organizations. Admin only. */
export async function GET(req: NextRequest) {
  const admin = await requireAdmin();
  if (!admin.ok) return admin.response;
  const sp = new URL(req.url).searchParams;
  try {
    return NextResponse.json(await listAgents({ q: sp.get('q') ?? '', kind: sp.get('kind') ?? '', status: sp.get('status') ?? '', orgId: sp.get('orgId') ?? '', page: Number(sp.get('page')) || 1, pageSize: Number(sp.get('pageSize')) || 25 }));
  } catch (e) {
    console.error('[admin agents]', e);
    return NextResponse.json({ error: 'Could not load agents.' }, { status: 500 });
  }
}
