import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { guardInstalled } from '@/lib/v2Setup';
import { denyViewer, leadById, requireCrm, taskVisibility, workspaceUsers } from '@/lib/crm/access';
import { crmActor, linkContacts, saveTask, sharedTasks } from '@/lib/crm/core/campaignRecords';
import { CrmError } from '@/lib/crm/core/service';

export const dynamic = 'force-dynamic';

/** GET ?scope=mine|all&done=0|1: the tasks about campaign contacts, overdue and soonest first. Most are the CRM's own; a few older ones are still kept here. */
export const GET = (req: NextRequest) => guardInstalled(async () => {
  const a = await requireCrm(req); if (!a.ok) return a.response;
  const { ctx } = a; const sp = new URL(req.url).searchParams;
  const mine = sp.get('scope') !== 'all'; const done = sp.get('done') === '1';
  const about = { select: { id: true, email: true, name: true, business: true } } as const;
  const kept = { AND: [ctx.rowWhere, taskVisibility(ctx)] };
  const [older, moved, leads, users, crm] = await Promise.all([
    prisma.crmTask.findMany({ where: { AND: [kept, { movedAt: null, doneAt: done ? { not: null } : null }, ...(mine ? [{ OR: [{ assigneeId: ctx.userId }, { assigneeId: null }] }] : [])] }, orderBy: done ? { doneAt: 'desc' } : [{ dueAt: 'asc' }, { createdAt: 'asc' }], take: 200, include: { lead: about } }),
    prisma.crmTask.findMany({ where: { AND: [kept, { movedAt: { not: null } }] }, orderBy: { createdAt: 'desc' }, take: 2000, select: { id: true, lead: about } }),
    prisma.outreachLead.findMany({ where: ctx.leadWhere, orderBy: { createdAt: 'desc' }, take: 2000, select: { ...about.select, orgId: true } }),
    workspaceUsers(ctx), crmActor(ctx),
  ]);
  const links = await linkContacts(crm, leads);
  const of = new Map<string, (typeof leads)[number]>(); for (const l of leads) { const k = links.get(l.id); if (k?.visible && !of.has(k.contactId)) of.set(k.contactId, l); }
  const from = new Map(moved.map((t) => [t.id, t.lead]));
  const shared = await sharedTasks(crm, Array.from(of.keys()), Array.from(from.keys()), { done, mine, take: 200 });
  const when = (d: Date | null) => d?.getTime() ?? 0;
  const tasks = [...older, ...shared.map((t) => ({ ...t, lead: from.get(t.id) ?? of.get(t.contactId) ?? null }))].sort((x, y) => (done ? when(y.doneAt) - when(x.doneAt) : when(x.dueAt) - when(y.dueAt))).slice(0, 200);
  const nm = (id: string | null) => (id ? users.find((u) => u.id === id)?.name || users.find((u) => u.id === id)?.email || 'Former teammate' : null);
  const now = Date.now();
  return NextResponse.json({ tasks: tasks.map((t) => ({ id: t.id, title: t.title, dueAt: t.dueAt?.toISOString() ?? null, doneAt: t.doneAt?.toISOString() ?? null, assigneeId: t.assigneeId, assigneeName: nm(t.assigneeId), overdue: !t.doneAt && !!t.dueAt && t.dueAt.getTime() < now, contact: t.lead ? { id: t.lead.id, label: t.lead.business || t.lead.name || t.lead.email } : null })) });
});

/** POST { title, leadId?, dueAt?, assigneeId? } */
export const POST = (req: NextRequest) => guardInstalled(async () => {
  const a = await requireCrm(req); if (!a.ok) return a.response;
  const { ctx } = a; const ro = denyViewer(ctx); if (ro) return ro;
  const b = await req.json().catch(() => ({})) as { title?: unknown; leadId?: unknown; dueAt?: unknown; assigneeId?: unknown };
  const title = typeof b.title === 'string' ? b.title.replace(/\s+/g, ' ').trim().slice(0, 300) : '';
  if (!title) return NextResponse.json({ error: 'Describe the task.' }, { status: 400 });
  let dueAt: Date | null = null;
  if (b.dueAt !== undefined && b.dueAt !== null && b.dueAt !== '') { dueAt = new Date(String(b.dueAt)); if (Number.isNaN(dueAt.getTime())) return NextResponse.json({ error: 'That due date is not valid.' }, { status: 400 }); }
  let lead: { id: string; orgId: string | null; email: string; name: string | null; business: string | null } | null = null;
  if (typeof b.leadId === 'string' && b.leadId) { lead = await prisma.outreachLead.findFirst({ where: leadById(ctx, b.leadId), select: { id: true, orgId: true, email: true, name: true, business: true } }); if (!lead) return NextResponse.json({ error: 'Contact not found.' }, { status: 404 }); }
  let assigneeId: string | null = ctx.userId;
  if ('assigneeId' in b) {
    if (b.assigneeId === null || b.assigneeId === '') assigneeId = null;
    else if (typeof b.assigneeId === 'string' && (await workspaceUsers(ctx)).some((u) => u.id === b.assigneeId)) assigneeId = b.assigneeId;
    else return NextResponse.json({ error: 'That person is not on the team.' }, { status: 400 });
  }
  if (lead) {
    try { const id = await saveTask(ctx, lead, { title, dueAt, assigneeId }); if (id) return NextResponse.json({ id }, { status: 201 }); }
    catch (e) { if (e instanceof CrmError) return NextResponse.json({ error: e.message }, { status: e.status }); throw e; }
  }
  const t = await prisma.crmTask.create({ data: { ownerId: ctx.ownerId, orgId: ctx.orgId, leadId: lead?.id ?? null, assigneeId, title, dueAt, createdBy: ctx.userId } });
  return NextResponse.json({ id: t.id }, { status: 201 });
});
