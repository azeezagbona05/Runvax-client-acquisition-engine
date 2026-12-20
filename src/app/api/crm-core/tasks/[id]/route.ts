import { NextRequest, NextResponse } from 'next/server';
import { crmRoute, body } from '@/lib/crm/core/route';
import { updateTask } from '@/lib/crm/core/tasks';

export const dynamic = 'force-dynamic';
export const PATCH = (req: NextRequest, { params }: { params: { id: string } }) => crmRoute(req, 'agent', async (a) => NextResponse.json({ id: (await updateTask(a, params.id, await body(req))).id }));
