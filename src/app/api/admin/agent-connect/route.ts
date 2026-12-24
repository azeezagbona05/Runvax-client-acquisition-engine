import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/adminAuth';
import { developerView, platformsView, telegramView, whatsappView } from '@/lib/adminConsole/agentConnect';

export const dynamic = 'force-dynamic';

/** Agent Connect administration. `?view=platforms|telegram|whatsapp|developer`. Read-only, admin only, never returns a token or secret. */
export async function GET(req: NextRequest) {
  const admin = await requireAdmin();
  if (!admin.ok) return admin.response;
  const sp = new URL(req.url).searchParams;
  const view = sp.get('view') ?? 'platforms';
  try {
    if (view === 'platforms') return NextResponse.json(await platformsView());
    if (view === 'telegram') return NextResponse.json(await telegramView({ page: sp.get('page'), q: sp.get('q'), status: sp.get('status') }));
    if (view === 'whatsapp') return NextResponse.json(await whatsappView());
    if (view === 'developer') return NextResponse.json(await developerView({ page: sp.get('page'), q: sp.get('q') }));
    return NextResponse.json({ error: 'Unknown view.' }, { status: 400 });
  } catch (e) {
    console.error('[admin agent-connect]', view, e);
    return NextResponse.json({ error: 'Could not load this view.' }, { status: 500 });
  }
}
