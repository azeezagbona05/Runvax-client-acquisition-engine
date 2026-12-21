import { NextRequest, NextResponse } from 'next/server';
import { studioRoute } from '@/lib/studio/route';
import { embedEnabled } from '@/lib/studio/forms/flag';
import { disableForm, shapeForm } from '@/lib/studio/forms/store';

export const dynamic = 'force-dynamic';
/** Changes what is live on the public internet, so it needs a manager or above. */
export const POST = (req: NextRequest, { params }: { params: Promise<{ formId: string }> }) => studioRoute(req, 'manager', async (a) => {
  if (!embedEnabled()) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const f = await disableForm(a.orgId, (await params).formId);
  return f ? NextResponse.json({ form: shapeForm(f) }) : NextResponse.json({ error: 'Form not found.' }, { status: 404 });
});
