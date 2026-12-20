import { NextRequest, NextResponse } from 'next/server';
import { crmRoute, body } from '@/lib/crm/core/route';
import { addNote } from '@/lib/crm/core/service';

export const POST = (req: NextRequest, { params }: { params: { id: string } }) => crmRoute(req, 'agent', async (a) => {
  const b = await body(req);
  await addNote(a, params.id, b.body, b.kind === 'call' ? 'call' : 'note');
  return NextResponse.json({ ok: true }, { status: 201 });
});
