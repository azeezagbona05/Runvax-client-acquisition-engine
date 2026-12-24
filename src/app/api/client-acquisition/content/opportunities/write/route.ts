import { NextRequest, NextResponse } from 'next/server';
import { requireContentAccess } from '@/lib/content/access';
import { queueTopics, MAX_BATCH } from '@/lib/content/topicQueue';

export const dynamic = 'force-dynamic';

/** POST { ids } : queue the writing of several topics at once. The background runs write them one by one; nobody has to keep the page open. */
export async function POST(req: NextRequest) {
  const a = await requireContentAccess(req, 'content.edit'); if (!a.ok) return a.response;
  const b = await req.json().catch(() => ({})) as { ids?: unknown };
  const ids = Array.isArray(b.ids) ? Array.from(new Set(b.ids.filter((x): x is string => typeof x === 'string' && !!x))) : [];
  if (!ids.length) return NextResponse.json({ error: 'Choose at least one topic.' }, { status: 400 });
  if (ids.length > MAX_BATCH) return NextResponse.json({ error: `Choose up to ${MAX_BATCH} topics at a time.` }, { status: 400 });
  return NextResponse.json({ queued: await queueTopics(a.orgId, ids) }, { status: 202 });
}
