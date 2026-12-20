import { NextRequest, NextResponse } from 'next/server';
import { crmRoute, body } from '@/lib/crm/core/route';
import { listFields, createField, deleteField } from '@/lib/crm/core/queries';

export const dynamic = 'force-dynamic';
export const GET = (req: NextRequest) => crmRoute(req, 'viewer', async (a) => NextResponse.json({ fields: await listFields(a) }));
export const POST = (req: NextRequest) => crmRoute(req, 'admin', async (a) => NextResponse.json({ field: await createField(a, await body(req)) }, { status: 201 }));
export const DELETE = (req: NextRequest) => crmRoute(req, 'admin', async (a) => { await deleteField(a, String((await body(req)).id ?? '')); return NextResponse.json({ ok: true }); });
