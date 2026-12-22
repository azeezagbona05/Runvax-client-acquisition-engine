import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { listContext, listOr404, readOnlyResponse } from '@/lib/prospecting/listAuth';
import { mayDeleteList, nameKeyOf } from '@/lib/prospecting/leadListStore';

export const dynamic = 'force-dynamic';
const PAGE = 50;

/** GET ?page=&q=&sort= — one list and one page of its prospects (paged on the server). */
export async function GET(req: NextRequest, { params }: { params: { id: string } }) {
  const ctx = await listContext(req);
  if (!ctx.ok) return ctx.response;
  const found = await listOr404(ctx, params.id);
  if (!found.list) return found.response;
  const sp = req.nextUrl.searchParams;
  const page = Math.max(1, Math.floor(Number(sp.get('page')) || 1));
  const q = (sp.get('q') ?? '').trim().slice(0, 80);
  const where = { listId: found.list.id, orgId: ctx.orgId, ...(q ? { OR: [{ name: { contains: q } }, { company: { contains: q } }, { email: { contains: q } }, { title: { contains: q } }] } : {}) };
  const [total, items] = await Promise.all([
    prisma.leadListItem.count({ where }),
    prisma.leadListItem.findMany({ where, orderBy: [{ name: 'asc' }, { id: 'asc' }], skip: (page - 1) * PAGE, take: PAGE }),
  ]);
  return NextResponse.json({ list: { id: found.list.id, name: found.list.name, description: found.list.description }, canWrite: ctx.write, total, page, pageSize: PAGE, items });
}

/** PATCH { name?, description? } */
export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) {
  const ctx = await listContext(req);
  if (!ctx.ok) return ctx.response;
  if (!ctx.write) return readOnlyResponse();
  const found = await listOr404(ctx, params.id);
  if (!found.list) return found.response;
  const b = await req.json().catch(() => ({})) as { name?: unknown; description?: unknown };
  const data: { name?: string; nameKey?: string; description?: string | null } = {};
  if (typeof b.name === 'string') {
    const name = b.name.replace(/\s+/g, ' ').trim().slice(0, 120);
    if (name.length < 2) return NextResponse.json({ error: 'Give the list a name.' }, { status: 400 });
    const clash = await prisma.leadList.findFirst({ where: { orgId: ctx.orgId, nameKey: nameKeyOf(name), NOT: { id: found.list.id } }, select: { id: true } });
    if (clash) return NextResponse.json({ error: 'A list with that name already exists.' }, { status: 409 });
    data.name = name; data.nameKey = nameKeyOf(name);
  }
  if (typeof b.description === 'string') data.description = b.description.trim().slice(0, 300) || null;
  await prisma.leadList.update({ where: { id: found.list.id }, data });
  return NextResponse.json({ ok: true });
}

/** DELETE — removes the list and its saved prospects (managers and above). Campaign leads and CRM records made from it are not touched. */
export async function DELETE(req: NextRequest, { params }: { params: { id: string } }) {
  const ctx = await listContext(req);
  if (!ctx.ok) return ctx.response;
  const found = await listOr404(ctx, params.id);
  if (!found.list) return found.response;
  if (!mayDeleteList(ctx.scope, found.list.createdById, ctx.userId)) return NextResponse.json({ error: 'Only managers and above can delete a list.' }, { status: 403 });
  await prisma.leadList.delete({ where: { id: found.list.id } });
  return NextResponse.json({ ok: true });
}
