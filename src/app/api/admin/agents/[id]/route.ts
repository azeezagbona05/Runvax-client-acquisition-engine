import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/adminAuth';
import { getAgent } from '@/lib/adminConsole/agents';

export const dynamic = 'force-dynamic';

export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  const admin = await requireAdmin();
  if (!admin.ok) return admin.response;
  try {
    const a = await getAgent(params.id);
    return a ? NextResponse.json(a) : NextResponse.json({ error: 'Not found' }, { status: 404 });
  } catch (e) {
    console.error('[admin agent]', e);
    return NextResponse.json({ error: 'Could not load the agent.' }, { status: 500 });
  }
}
