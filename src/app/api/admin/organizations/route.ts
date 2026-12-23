import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/adminAuth';
import { listOrganizations } from '@/lib/adminConsole/organizations';

export const dynamic = 'force-dynamic';

/** Organizations list for the admin panel: search, filters, sorting, paging. Admin only. */
export async function GET(req: NextRequest) {
  const admin = await requireAdmin();
  if (!admin.ok) return admin.response;
  const sp = new URL(req.url).searchParams;
  try {
    return NextResponse.json(await listOrganizations({ q: sp.get('q') ?? '', status: sp.get('status') ?? '', kind: sp.get('kind') ?? '', sort: sp.get('sort') ?? '', page: Number(sp.get('page')) || 1, pageSize: Number(sp.get('pageSize')) || 25 }));
  } catch (e) {
    console.error('[admin organizations]', e);
    return NextResponse.json({ error: 'Could not load organizations.' }, { status: 500 });
  }
}
