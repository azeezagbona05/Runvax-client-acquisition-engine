import { createHash } from 'crypto';
import { prisma } from '@/lib/prisma';
import { inCountry, queryWithCountry, searchPlaces } from '@/lib/google-places';
import { finderQuery } from '@/lib/acqFinder';
import { planForOrg } from '@/lib/business/entitlements';
import { checkAndIncrementSearchForUser, checkLocationRestriction, logGooglePlacesReqs } from '@/lib/usage';

/** Business search as Find Prospects runs it, shared by the page's route and the assistant tools: one cache, one set of limits. */
export const CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

export function buildCacheKey(query: string, country: string, radius: number, lat?: number, lng?: number) {
  const parts = [query.toLowerCase().trim(), country, String(radius)];
  if (lat !== undefined && lng !== undefined) {
    // Round to 2 decimal places (~1 km grid) so nearby GPS searches share the same cache
    parts.push(String(Math.round(lat * 100) / 100));
    parts.push(String(Math.round(lng * 100) / 100));
  }
  return createHash('sha256').update(parts.join('|')).digest('hex');
}

export const freshSearch = (cacheKey: string) => prisma.searchCache.findFirst({ where: { cacheKey, createdAt: { gte: new Date(Date.now() - CACHE_TTL_MS) } } });

/** Google's answer as RUNVAX businesses, without the ones outside the chosen country. */
export function toBusinesses(places: unknown[] | undefined, cc: string) {
  return (places || []).filter((place: unknown) => !cc || inCountry(place, cc)).map((place: unknown) => {
    const p = place as Record<string, unknown>;
    const displayName = p.displayName as Record<string, string> | undefined;
    const primaryType = p.primaryTypeDisplayName as Record<string, string> | undefined;
    const loc = p.location as { latitude: number; longitude: number } | undefined;
    return {
      id: p.id,
      name: displayName?.text || 'Unknown Business',
      address: p.formattedAddress || '',
      phone: p.nationalPhoneNumber,
      phoneIntl: p.internationalPhoneNumber,
      website: p.websiteUri,
      hasWebsite: !!p.websiteUri,
      category: primaryType?.text || 'Business',
      location: loc,
      rating: p.rating,
      reviewCount: p.userRatingCount,
      status: p.businessStatus,
    };
  });
}
export type FoundBusiness = ReturnType<typeof toBusinesses>[number];

/** Keeps the result set (7 days) and the businesses in it (90 days). Returns the stored search. */
export async function saveSearch(p: { cacheKey: string; query: string; country?: string; location?: string; radius: number; businesses: FoundBusiness[] }) {
  const now = new Date();
  const cityFromQuery = p.location ?? '';
  const countryCode = p.country ?? 'NG';
  const { businesses, cacheKey, query, radius } = p;
  const [search] = await Promise.all([
    // Save search result set to cache (upsert refreshes createdAt)
    prisma.searchCache.upsert({
      where: { cacheKey },
      create: { cacheKey, query, country: countryCode, radius, results: businesses as object[], createdAt: now },
      update: { results: businesses as object[], createdAt: now },
    }),

    // Write individual businesses to proprietary African SMB database
    ...businesses.map((b) =>
      prisma.cachedBusiness.upsert({
        where: { placeId: b.id as string },
        create: {
          placeId: b.id as string,
          name: b.name,
          category: b.category,
          address: b.address as string | undefined,
          city: cityFromQuery,
          country: countryCode,
          phone: b.phone as string | undefined,
          website: b.website as string | undefined,
          hasWebsite: b.hasWebsite,
          rating: b.rating as number | undefined,
          reviewCount: b.reviewCount as number | undefined,
          timesSearched: 1,
        },
        update: {
          website: b.website as string | undefined,
          hasWebsite: b.hasWebsite,
          rating: b.rating as number | undefined,
          reviewCount: b.reviewCount as number | undefined,
          timesSearched: { increment: 1 },
        },
      }).catch(() => null) // two searches saving one business at once: the other one wins
    ),
  ]);

  // Capture today's snapshot of each business so change detection has
  // something to compare against later. createMany + skipDuplicates
  // relies on the (placeId, date) unique constraint to make this a
  // no-op when the business was already searched earlier today.
  void prisma.businessSnapshot.createMany({
    data: businesses.map((b) => ({
      placeId: b.id as string,
      date: now.toISOString().slice(0, 10),
      rating: b.rating as number | undefined,
      reviewCount: b.reviewCount as number | undefined,
      hasWebsite: b.hasWebsite,
    })),
    skipDuplicates: true,
  }).catch(() => { /* not critical — snapshots are best-effort */ });

  // Lazily clean up searchCache entries older than 7 days
  void prisma.searchCache.deleteMany({
    where: { createdAt: { lt: new Date(Date.now() - CACHE_TTL_MS) } },
  }).catch(() => {});

  // Snapshots hold cached Places content, so they fall under the same
  // 90-day retention policy as cachedBusiness below.
  void prisma.businessSnapshot.deleteMany({
    where: { capturedAt: { lt: new Date(Date.now() - 90 * 24 * 60 * 60 * 1000) } },
  }).catch(() => {});

  // Lazily clean up cachedBusiness entries not seen in 90 days (Google Places ToS compliance)
  void prisma.cachedBusiness.deleteMany({
    where: { lastSeenAt: { lt: new Date(Date.now() - 90 * 24 * 60 * 60 * 1000) } },
  }).catch(() => {});
  return search;
}

export type SearchFailure = { ok: false; status: number; message: string };
export type SearchDone = { ok: true; /** Null when nothing was found: an empty result is not kept. */ searchId: string | null; businesses: FoundBusiness[]; cached: boolean; remaining: number | null; limit: number | null };

/** One search for a signed-in person working in an organization, with no web request behind it. A repeat inside 7 days is free. */
export async function searchForUser(p: { userId: string; orgId: string; what: string; location: string; country: string }): Promise<SearchDone | SearchFailure> {
  const user = await prisma.user.findUnique({ where: { id: p.userId }, select: { plan: true } });
  const plan = await planForOrg(user?.plan ?? 'free', p.userId, p.orgId), cc = p.country.toUpperCase(), radius = 5;
  // Checked before anything is counted, so a refused place does not use up a search.
  const place = await checkLocationRestriction(p.userId, plan, p.location, cc);
  if (!place.ok) return { ok: false, status: 403, message: ((await place.error!.json()) as { error: string }).error };

  const query = finderQuery(p.what, p.location), q = queryWithCountry(query, cc), cacheKey = buildCacheKey(q, cc, radius);
  const had = await freshSearch(cacheKey);
  if (had) return { ok: true, searchId: had.id, businesses: had.results as unknown as FoundBusiness[], cached: true, remaining: null, limit: null };

  const use = await checkAndIncrementSearchForUser(p.userId, plan);
  if (!use.ok) return use.code === 'SUSPENDED' ? { ok: false, status: 403, message: 'This account has been suspended.' } : { ok: false, status: 402, message: `Today's search limit is used up (${use.used} of ${use.limit}). It resets at midnight UTC.` };
  const max = use.resultsPerSearch ?? 20, maxPages = max === Infinity ? 3 : Math.ceil(max / 20);
  let places: unknown[];
  try { places = (await searchPlaces({ query: q, radius, maxPages })).places; }
  catch (e) { console.error('[business-search]', e instanceof Error ? e.message.slice(0, 160) : 'error'); return { ok: false, status: 503, message: 'Business search is not available right now. Try again later.' }; }
  void logGooglePlacesReqs(p.userId, Math.min(maxPages, Math.ceil(places.length / 20) || 1));
  const all = toBusinesses(places, cc), businesses = max === Infinity ? all : all.slice(0, max);
  const saved = businesses.length ? await saveSearch({ cacheKey, query, country: cc, location: p.location, radius, businesses }) : null;
  return { ok: true, searchId: saved?.id ?? null, businesses, cached: false, remaining: use.remaining ?? null, limit: use.limit ?? null };
}

/** The businesses picked from an earlier search, exactly as they were found. Null when that search has expired. */
export async function pickFromSearch(searchId: string, ids: string[]): Promise<{ found: FoundBusiness[]; missing: string[] } | null> {
  const s = await prisma.searchCache.findFirst({ where: { id: searchId, createdAt: { gte: new Date(Date.now() - CACHE_TTL_MS) } }, select: { results: true } });
  if (!s) return null;
  const by = new Map((s.results as unknown as FoundBusiness[]).map((b) => [String(b.id), b])), want = Array.from(new Set(ids));
  return { found: want.flatMap((id) => by.get(id) ?? []), missing: want.filter((id) => !by.has(id)) };
}
