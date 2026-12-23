import { NextRequest, NextResponse } from 'next/server';
import { requireActivityAccess } from '@/lib/audit/access';
import { exportActivityCsv } from '@/lib/audit/query';
import { recordAuditSafe, reqMeta } from '@/lib/audit/service';
import { prisma } from '@/lib/prisma';
import { filtersOf, surfaceOf } from '../_params';

export const dynamic = 'force-dynamic';

/** CSV download. Owners and admins only, rate limited, capped, and the export itself is written to the security trail. */
export async function GET(req: NextRequest) {
  const a = await requireActivityAccess(req, 'export', surfaceOf(req)); if (!a.ok) return a.response;
  const f = filtersOf(req);
  const r = await exportActivityCsv({ orgId: a.orgId, stream: a.surface, categories: a.categories, sensitive: a.sensitive }, f);
  await recordAuditSafe(prisma, { orgId: a.orgId, actorType: 'user', actorId: a.userId, action: 'audit.exported', targetType: 'activity_log', description: `Exported ${r.count} ${a.surface === 'security' ? 'security & audit' : 'activity'} records`, meta: { rows: r.count, truncated: r.truncated, surface: a.surface, filters: Object.fromEntries(Object.entries(f).filter(([, v]) => v)) }, ...reqMeta(req) });
  return new NextResponse(r.csv, { headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="runvax-${a.surface}-${new Date().toISOString().slice(0, 10)}.csv"`, 'Cache-Control': 'no-store' } });
}
