import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { guardInstalled } from '@/lib/v2Setup';
import { canAssignAny, denyViewer, requireCrm, taskVisibility, workspaceUsers, type CrmContext } from '@/lib/crm/access';
import { changeSharedTask } from '@/lib/crm/core/campaignRecords';
import { CrmError } from '@/lib/crm/core/service';

export const dynamic = 'force-dynamic';

const find = (id: string, ctx: CrmContext) => prisma.crmTask.findFirst({ where: { AND: [{ id }, ctx.rowWhere, taskVisibility(ctx)] } });

/** The task is the CRM's: either it was brought over from here (`t`), or it was never kept here. */
async function shared(ctx: CrmContext, id: string, patch: Parameters<typeof changeSharedTask>[2], t: Awaited<ReturnType<typeof find>>) {
  try { await changeSharedTask(ctx, id, patch, t && { mayEdit: (x) => canAssignAny(ctx) || x.createdById === ctx.userId || x.assigneeId === ctx.userId }); return NextResponse.json({ ok: true }); }
  catch (e) { if (e instanceof CrmError) return NextResponse.json({ error: e.message }, { status: e.status }); throw e; }
}

/** PATCH { done?, title?, dueAt?, assigneeId? }. Anyone on the team can tick a task done; only its creator, assignee, an admin or the owner can change or delete it. */
export const PATCH = (req: NextRequest, { params }: { params: { id: string } }) => guardInstalled(async () => {
  const a = await requireCrm(req); if (!a.ok) return a.response;
  const { ctx } = a; const ro = denyViewer(ctx); if (ro) return ro;
  const t = await find(params.id, ctx), own = !!t && !t.movedAt;
  const b = await req.json().catch(() => ({})) as { done?: unknown; title?: unknown; dueAt?: unknown; assigneeId?: unknown };
  const data: { title?: string; dueAt?: Date | null; assigneeId?: string | null; doneAt?: Date | null; doneBy?: string | null } = {};
  if (typeof b.done === 'boolean') { data.doneAt = b.done ? new Date() : null; data.doneBy = b.done ? ctx.userId : null; }
  const edits = 'title' in b || 'dueAt' in b || 'assigneeId' in b;
  if (own && edits && !(canAssignAny(ctx) || t.createdBy === ctx.userId || t.assigneeId === ctx.userId)) return NextResponse.json({ error: 'Only the person who made or owns this task, or an admin, can change it.' }, { status: 403 });
  if ('title' in b) { const s = typeof b.title === 'string' ? b.title.replace(/\s+/g, ' ').trim().slice(0, 300) : ''; if (!s) return NextResponse.json({ error: 'Describe the task.' }, { status: 400 }); data.title = s; }
  if ('dueAt' in b) { if (b.dueAt === null || b.dueAt === '') data.dueAt = null; else { const d = new Date(String(b.dueAt)); if (Number.isNaN(d.getTime())) return NextResponse.json({ error: 'That due date is not valid.' }, { status: 400 }); data.dueAt = d; } }
  if ('assigneeId' in b) {
    if (b.assigneeId === null || b.assigneeId === '') data.assigneeId = null;
    else if (typeof b.assigneeId === 'string' && (await workspaceUsers(ctx)).some((u) => u.id === b.assigneeId)) data.assigneeId = b.assigneeId;
    else return NextResponse.json({ error: 'That person is not on the team.' }, { status: 400 });
  }
  if (!Object.keys(data).length) return NextResponse.json({ error: 'Nothing to update.' }, { status: 400 });
  if (!own) { const { doneAt: _at, doneBy: _by, ...rest } = data; return shared(ctx, params.id, { ...rest, ...(typeof b.done === 'boolean' ? { done: b.done } : {}) }, t); }
  await prisma.crmTask.update({ where: { id: t.id }, data });
  return NextResponse.json({ ok: true });
});

export const DELETE = (req: NextRequest, { params }: { params: { id: string } }) => guardInstalled(async () => {
  const a = await requireCrm(req); if (!a.ok) return a.response;
  const { ctx } = a; const ro = denyViewer(ctx); if (ro) return ro;
  const t = await find(params.id, ctx); if (!t || t.movedAt) return shared(ctx, params.id, 'delete', t);
  if (!(canAssignAny(ctx) || t.createdBy === ctx.userId)) return NextResponse.json({ error: 'Only the person who made this task, or an admin, can delete it.' }, { status: 403 });
  await prisma.crmTask.delete({ where: { id: t.id } });
  return NextResponse.json({ ok: true });
});
