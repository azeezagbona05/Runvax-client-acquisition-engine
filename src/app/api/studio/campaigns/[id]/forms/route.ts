import { NextRequest, NextResponse } from 'next/server';
import { studioRoute } from '@/lib/studio/route';
import { embedEnabled } from '@/lib/studio/forms/flag';
import { createForm, listForms, shapeForm as shape } from '@/lib/studio/forms/store';

export const dynamic = 'force-dynamic';
type Ctx = { params: Promise<{ id: string }> };
const off = () => NextResponse.json({ error: 'Not found' }, { status: 404 });

export const GET = (req: NextRequest, { params }: Ctx) => studioRoute(req, 'viewer', async (a) => {
  if (!embedEnabled()) return off();
  return NextResponse.json({ forms: (await listForms(a.orgId, (await params).id)).map(shape) });
});

export const POST = (req: NextRequest, { params }: Ctx) => studioRoute(req, 'agent', async (a) => {
  if (!embedEnabled()) return off();
  const b = await req.json().catch(() => ({}));
  const f = await createForm(a.orgId, (await params).id, b?.name);
  if (!f) return NextResponse.json({ error: 'The campaign was not found, or it has reached the limit of forms.' }, { status: 404 });
  return NextResponse.json({ form: shape(f) });
});
