import { NextRequest, NextResponse } from 'next/server';
import { body } from '@/lib/crm/core/route';
import { salesRoute } from '@/lib/crm/sales/route';
import { changeFile, fileResponse, readFile, removeFile } from '@/lib/crm/sales/files';

export const dynamic = 'force-dynamic';
type P = { params: { id: string } };
export const GET = (req: NextRequest, { params }: P) => salesRoute(req, null, async (a) => { const { file, data } = await readFile(a, params.id); return fileResponse(file, data, req.nextUrl.searchParams.get('download') === '1'); });
export const PATCH = (req: NextRequest, { params }: P) => salesRoute(req, 'portal.manage', async (a) => NextResponse.json(await changeFile(a, params.id, await body(req))));
export const DELETE = (req: NextRequest, { params }: P) => salesRoute(req, null, async (a) => { await removeFile(a, params.id); return NextResponse.json({ ok: true }); });
