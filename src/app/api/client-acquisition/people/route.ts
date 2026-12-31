import { NextRequest, NextResponse } from 'next/server';
import { requireCampaignUser } from '@/lib/campaignAuth';
import { rateLimit } from '@/lib/rateLimiter';
import { MAX_PEOPLE } from '@/lib/acqPeople';
import { lookUpPeople } from '@/lib/prospecting/businessPeople';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/**
 * POST { name, address?, website?, category?, max? } — the people at one business. RUNVAX's own contact intelligence. Answers { people, via, note? }.
 */
export async function POST(req: NextRequest) {
  const user = await requireCampaignUser(req);
  if (!user.ok) return user.response;
  if (!rateLimit(`acq-people:${user.userId}`, { maxRequests: 40, windowMs: 60_000 }).ok) return NextResponse.json({ error: 'Slow down: try again in a minute.' }, { status: 429 });

  const b = await req.json().catch(() => null) as { name?: unknown; address?: unknown; website?: unknown; category?: unknown; max?: unknown } | null;
  const str = (v: unknown, n: number) => (typeof v === 'string' ? v.trim().slice(0, n) : '');
  const name = str(b?.name, 160);
  if (!name) return NextResponse.json({ error: 'Business name required.' }, { status: 400 });
  const max = Math.max(1, Math.min(MAX_PEOPLE, Math.floor(Number(b?.max)) || 5));

  return NextResponse.json(await lookUpPeople(user.userId, { name, address: str(b?.address, 300), website: str(b?.website, 300), category: str(b?.category, 80), max }));
}
