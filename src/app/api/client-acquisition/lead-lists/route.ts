import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { listContext, readOnlyResponse } from '@/lib/prospecting/listAuth';
import { addItems, nameKeyOf } from '@/lib/prospecting/leadListStore';

export const dynamic = 'force-dynamic';

/** GET — the organization's lead lists with how many prospects each holds. */
export async function GET(req: NextRequest) {
  const ctx = await listContext(req);
  if (!ctx.ok) return ctx.response;
  const lists = await prisma.leadList.findMany({ where: { orgId: ctx.orgId }, orderBy: { updatedAt: 'desc' }, take: 200, include: { _count: { select: { items: true } } } });
  return NextResponse.json({ canWrite: ctx.write, lists: lists.map((l) => ({ id: l.id, name: l.name, description: l.description, count: l._count.items, updatedAt: l.updatedAt })) });
}

/** POST { name, description?, items? } — makes a list (optionally with its first prospects). A name already used in this organization answers 409 with the existing list. */
export async function POST(req: NextRequest) {
  const ctx = await listContext(req);
  if (!ctx.ok) return ctx.response;
  if (!ctx.write) return readOnlyResponse();
  const b = await req.json().catch(() => ({})) as { name?: unknown; description?: unknown; items?: unknown };
  const name = typeof b.name === 'string' ? b.name.replace(/\s+/g, ' ').trim().slice(0, 120) : '';
  if (name.length < 2) return NextResponse.json({ error: 'Give the list a name.' }, { status: 400 });
  const nameKey = nameKeyOf(name);
  const existing = await prisma.leadList.findFirst({ where: { orgId: ctx.orgId, nameKey }, select: { id: true, name: true } });
  if (existing) return NextResponse.json({ error: 'A list with that name already exists.', existing }, { status: 409 });
  let list;
  try {
    list = await prisma.leadList.create({ data: { orgId: ctx.orgId, createdById: ctx.userId, name, nameKey, description: typeof b.description === 'string' ? b.description.trim().slice(0, 300) || null : null } });
  } catch (e) {
    if ((e as { code?: string }).code === 'P2002') return NextResponse.json({ error: 'A list with that name already exists.' }, { status: 409 });
    throw e;
  }
  const added = Array.isArray(b.items) ? await addItems(ctx.orgId, list.id, ctx.userId, b.items) : null;
  return NextResponse.json({ id: list.id, name: list.name, ...(added ? { saved: added } : {}) }, { status: 201 });
}
