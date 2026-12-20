import { NextRequest, NextResponse } from 'next/server';
import { crmRoute, body } from '@/lib/crm/core/route';
import { createTask, listTasks } from '@/lib/crm/core/tasks';

export const dynamic = 'force-dynamic';
export const GET = (req: NextRequest) => crmRoute(req, 'viewer', async (a) => {
  const sp = new URL(req.url).searchParams; const g = (k: string) => sp.get(k) ?? undefined;
  return NextResponse.json(await listTasks(a, { view: g('view'), assignee: g('assignee'), contactId: g('contactId'), priority: g('priority'), q: g('q') }));
});
export const POST = (req: NextRequest) => crmRoute(req, 'agent', async (a) => NextResponse.json({ id: (await createTask(a, await body(req))).id }, { status: 201 }));
