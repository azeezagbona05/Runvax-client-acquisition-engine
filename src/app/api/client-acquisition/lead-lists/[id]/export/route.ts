import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { auditOrgUser } from '@/lib/audit/route';
import { listContext, listOr404 } from '@/lib/prospecting/listAuth';
import { itemsToCsv, type ListItemInput } from '@/lib/prospecting/leadLists';

export const dynamic = 'force-dynamic';

/** GET — the whole list as a CSV download (up to 20,000 rows). */
export async function GET(req: NextRequest, { params }: { params: { id: string } }) {
  const ctx = await listContext(req);
  if (!ctx.ok) return ctx.response;
  const found = await listOr404(ctx, params.id);
  if (!found.list) return found.response;
  const items = await prisma.leadListItem.findMany({ where: { listId: found.list.id, orgId: ctx.orgId }, orderBy: [{ name: 'asc' }, { id: 'asc' }], take: 20_000 });
  await auditOrgUser(req, ctx.orgId, ctx.userId, { action: 'prospect.exported', targetType: 'lead_list', targetId: found.list.id, targetName: found.list.name, description: `Exported ${items.length} prospects`, meta: { rows: items.length } });
  const file = found.list.name.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').toLowerCase() || 'lead-list';
  return new NextResponse(itemsToCsv(items as unknown as Array<ListItemInput & { discoveredAt: Date }>), { headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${file}.csv"` } });
}
