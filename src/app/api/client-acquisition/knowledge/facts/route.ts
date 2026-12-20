import { NextRequest, NextResponse } from 'next/server';
import { requireCampaignUser } from '@/lib/campaignAuth';
import { workspaceScope } from '@/lib/org/scope';
import { rateLimit } from '@/lib/rateLimiter';
import { discoveryEnabled } from '@/lib/knowledge/discovery/enabled';
import { KnowledgeAccessError } from '@/lib/knowledge/discovery/manage';
import { addManualFact, dismissFact, editFact, manualFacts, openConflicts, removeManualFact, resolveConflict } from '@/lib/knowledge/discovery/review';

export const dynamic = 'force-dynamic';
const fail = (e: unknown) => e instanceof KnowledgeAccessError ? NextResponse.json({ error: e.message }, { status: e.status }) : NextResponse.json({ error: 'Something went wrong. Try again.' }, { status: 500 });

/** GET: the owner's own details and the open disagreements with the website, for this organization. */
export async function GET(req: NextRequest) {
  const u = await requireCampaignUser(req); if (!u.ok) return u.response;
  if (!discoveryEnabled()) return NextResponse.json({ error: 'Not available.' }, { status: 404 });
  try { const scope = workspaceScope(await u.scope()); return NextResponse.json({ manual: await manualFacts(scope), conflicts: await openConflicts(scope) }); } catch (e) { return fail(e); }
}

/** POST { action: add {type, subject?, text} | edit {id, text} | dismiss {id} | remove {id} | resolve {key, keep} }. Needs the "manage knowledge" permission. */
export async function POST(req: NextRequest) {
  const u = await requireCampaignUser(req); if (!u.ok) return u.response;
  if (!discoveryEnabled()) return NextResponse.json({ error: 'Not available.' }, { status: 404 });
  if (!rateLimit(`knowledge-facts:${u.userId}`, { maxRequests: 40, windowMs: 60_000 }).ok) return NextResponse.json({ error: 'Slow down: try again in a minute.' }, { status: 429 });
  const b = await req.json().catch(() => ({})) as { action?: unknown; id?: unknown; type?: unknown; subject?: unknown; text?: unknown; key?: unknown; keep?: unknown };
  const str = (v: unknown) => (typeof v === 'string' ? v : '');
  try {
    const scope = workspaceScope(await u.scope());
    switch (b.action) {
      case 'add': return NextResponse.json({ ok: true, ...(await addManualFact(scope, { type: str(b.type), subject: str(b.subject) || null, text: str(b.text) })) }, { status: 201 });
      case 'edit': await editFact(scope, str(b.id), str(b.text)); return NextResponse.json({ ok: true });
      case 'dismiss': await dismissFact(scope, str(b.id)); return NextResponse.json({ ok: true });
      case 'remove': await removeManualFact(scope, str(b.id)); return NextResponse.json({ ok: true });
      case 'resolve': return NextResponse.json({ ok: true, ...(await resolveConflict(scope, str(b.key), str(b.keep))) });
      default: return NextResponse.json({ error: 'Unknown action.' }, { status: 400 });
    }
  } catch (e) { return fail(e); }
}
