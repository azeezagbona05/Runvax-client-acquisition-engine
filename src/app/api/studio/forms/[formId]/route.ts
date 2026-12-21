import { NextRequest, NextResponse } from 'next/server';
import { studioRoute, readBody } from '@/lib/studio/route';
import { embedEnabled } from '@/lib/studio/forms/flag';
import { shapeForm, updateForm } from '@/lib/studio/forms/store';

export const dynamic = 'force-dynamic';
export const PATCH = (req: NextRequest, { params }: { params: Promise<{ formId: string }> }) => studioRoute(req, 'agent', async (a) => {
  if (!embedEnabled()) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const f = await updateForm(a.orgId, (await params).formId, await readBody(req));
  return f ? NextResponse.json({ form: shapeForm(f) }) : NextResponse.json({ error: 'Form not found.' }, { status: 404 });
});
