import { NextRequest, NextResponse } from 'next/server';
import { requireCampaignUser } from '@/lib/campaignAuth';
import { rateLimit } from '@/lib/rateLimiter';
import { getConnection } from '@/lib/integrations/store';
import { apolloPeople, MAX_PER_PAGE } from '@/lib/prospecting/providers/apollo';
import { cleanFilters, hasAnyFilter } from '@/lib/prospecting/peopleQuery';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

const STATUS = { key_rejected: 502, bad_filters: 422, rate_limited: 429, unavailable: 502 } as const;

/**
 * POST { filters, page?, perPage? } — people search through the user's OWN Apollo key. Costs no Apollo credits and returns no email,
 * phone or LinkedIn URL: those need a separate enrichment step. Nothing is stored here and no result is invented:
 * with no key connected, or no filter given, the answer is an explanation, never sample people.
 */
export async function GET() { return NextResponse.json({ error: 'Use POST.' }, { status: 405 }); }

export async function POST(req: NextRequest) {
  const user = await requireCampaignUser(req);
  if (!user.ok) return user.response;
  if (!rateLimit(`people-search:${user.userId}`, { maxRequests: 30, windowMs: 60_000 }).ok) return NextResponse.json({ error: 'Slow down: try again in a minute.' }, { status: 429 });

  const body = await req.json().catch(() => ({})) as { filters?: unknown; page?: unknown; perPage?: unknown };
  const filters = cleanFilters(body.filters);
  if (!hasAnyFilter(filters)) return NextResponse.json({ error: 'Add at least one filter, such as a job title or a place.' }, { status: 400 });
  const page = Number.isFinite(Number(body.page)) ? Math.max(1, Math.floor(Number(body.page))) : 1;
  const perPage = Number.isFinite(Number(body.perPage)) ? Math.min(MAX_PER_PAGE, Math.max(1, Math.floor(Number(body.perPage)))) : 25;

  const conn = await getConnection(user.userId, 'apollo').catch(() => null);
  const key = conn?.status === 'connected' ? conn.secrets.apiKey : '';
  if (!key) return NextResponse.json({ error: 'People search runs on your own Apollo account. Connect your Apollo API key in Integrations first.', needsKey: true }, { status: 409 });

  const r = await apolloPeople.search(key, filters, { page, perPage });
  if (!r.ok) return NextResponse.json({ error: r.error.message, kind: r.error.kind }, { status: STATUS[r.error.kind] });
  return NextResponse.json(r.result);
}
