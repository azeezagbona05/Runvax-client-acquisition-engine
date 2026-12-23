import { NextRequest, NextResponse } from 'next/server';
import { requireActivityAccess } from '@/lib/audit/access';
import { listActivity } from '@/lib/audit/query';
import { filtersOf, surfaceOf } from './_params';

export const dynamic = 'force-dynamic';

/** The organization's activity feed (or, with surface=security, its Security & Audit trail). Read-only: this route exports no write methods. */
export async function GET(req: NextRequest) {
  const a = await requireActivityAccess(req, 'read', surfaceOf(req)); if (!a.ok) return a.response;
  const sp = req.nextUrl.searchParams;
  const out = await listActivity({ orgId: a.orgId, stream: a.surface, categories: a.categories, sensitive: a.sensitive }, filtersOf(req), Number(sp.get('page')) || 1, Number(sp.get('pageSize')) || 25);
  return NextResponse.json(out, { headers: { 'Cache-Control': 'no-store' } });
}
