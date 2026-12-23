import { NextRequest, NextResponse } from 'next/server';
import { requireActivityAccess } from '@/lib/audit/access';
import { filterOptions } from '@/lib/audit/query';
import { can } from '@/lib/org/roles';
import { surfaceOf } from '../_params';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const a = await requireActivityAccess(req, 'read', surfaceOf(req)); if (!a.ok) return a.response;
  return NextResponse.json({ ...(await filterOptions({ orgId: a.orgId, stream: a.surface, categories: a.categories, sensitive: a.sensitive })), canExport: can(a.role, 'audit.export') }, { headers: { 'Cache-Control': 'no-store' } });
}
