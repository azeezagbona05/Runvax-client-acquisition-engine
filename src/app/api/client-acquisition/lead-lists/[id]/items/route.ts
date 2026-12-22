import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { listContext, listOr404, readOnlyResponse } from '@/lib/prospecting/listAuth';
import { addItems } from '@/lib/prospecting/leadListStore';

export const dynamic = 'force-dynamic';

/** POST { items: [...] } — saves prospects into the list. Duplicates are merged, never repeated; running it twice changes nothing. Answers { added, merged, skipped, overLimit }. */
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const ctx = await listContext(req);
  if (!ctx.ok) return ctx.response;
  if (!ctx.write) return readOnlyResponse();
  const found = await listOr404(ctx, params.id);
  if (!found.list) return found.response;
  const b = await req.json().catch(() => ({})) as { items?: unknown };
  if (!Array.isArray(b.items) || !b.items.length) return NextResponse.json({ error: 'Nothing to save.' }, { status: 400 });
  const result = await addItems(ctx.orgId, found.list.id, ctx.userId, b.items);
  await prisma.leadList.update({ where: { id: found.list.id }, data: { updatedAt: new Date() } });
  return NextResponse.json(result);
}

/** DELETE { ids } — removes saved prospects from this list only. */
export async function DELETE(req: NextRequest, { params }: { params: { id: string } }) {
  const ctx = await listContext(req);
  if (!ctx.ok) return ctx.response;
  if (!ctx.write) return readOnlyResponse();
  const found = await listOr404(ctx, params.id);
  if (!found.list) return found.response;
  const b = await req.json().catch(() => ({})) as { ids?: unknown };
  const ids = Array.isArray(b.ids) ? b.ids.filter((x): x is string => typeof x === 'string').slice(0, 500) : [];
  if (!ids.length) return NextResponse.json({ error: 'Choose what to remove.' }, { status: 400 });
  const r = await prisma.leadListItem.deleteMany({ where: { id: { in: ids }, listId: found.list.id, orgId: ctx.orgId } });
  return NextResponse.json({ removed: r.count });
}
