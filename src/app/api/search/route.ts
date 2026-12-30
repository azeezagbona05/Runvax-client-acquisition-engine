import { createHash } from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { getAppToken as getToken } from '@/lib/session';
import { inCountry, queryWithCountry, searchPlaces } from '@/lib/google-places';
import { checkAndIncrementSearch, checkLocationRestriction, logGooglePlacesReqs } from '@/lib/usage';
import { prisma } from '@/lib/prisma';
import { checkGuestSearch, setGuestCookie } from '@/lib/guestLimit';
import { getSiteSettings } from '@/lib/siteSettings';

export const dynamic = 'force-dynamic';

const CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

function buildCacheKey(query: string, country: string, radius: number, lat?: number, lng?: number) {
  const parts = [query.toLowerCase().trim(), country, String(radius)];
  if (lat !== undefined && lng !== undefined) {
    // Round to 2 decimal places (~1 km grid) so nearby GPS searches share the same cache
    parts.push(String(Math.round(lat * 100) / 100));
    parts.push(String(Math.round(lng * 100) / 100));
  }
  return createHash('sha256').update(parts.join('|')).digest('hex');
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { query, lat, lng, radius = 5, location, country, forceRefresh, guestPreview } = body;

    if (!query?.trim()) {
      return NextResponse.json({ error: 'Query is required' }, { status: 400 });
    }

    const token = await getToken({ req });
    const userId = (token?.id ?? token?.sub) as string | undefined;
    const isGuest = !userId;

    // The chosen country goes to Google too (it used to only drive plan limits), so a search for Victoria Island in Nigeria
    // cannot return Victoria in Texas or Canada.
    const cc = typeof country === 'string' && /^[A-Za-z]{2}$/.test(country) ? country.toUpperCase() : '';
    const q: string = cc ? queryWithCountry(query, cc) : query;
    const cacheKey = buildCacheKey(q, country ?? 'NG', radius, lat, lng);
    const sevenDaysAgo = new Date(Date.now() - CACHE_TTL_MS);

    // ── Cache hit path (authenticated users only, skippable with forceRefresh) ──
    if (!isGuest && !forceRefresh) {
      const cached = await prisma.searchCache.findFirst({
        where: { cacheKey, createdAt: { gte: sevenDaysAgo } },
      });

      if (cached) {
        const results = cached.results as Array<Record<string, unknown>>;
        const cachedIds = results.map((r) => r.id as string).filter(Boolean);

        // Run location check and PSI lookup in parallel
        const [locResult, psiRows] = await Promise.all([
          (location || country)
            ? prisma.user.findUnique({ where: { id: userId }, select: { plan: true } })
                .then((user) => checkLocationRestriction(
                  userId!, user?.plan ?? 'free',
                  (location as string) || '',
                  (country as string) || undefined,
                ))
            : Promise.resolve({ ok: true }),
          prisma.cachedBusiness.findMany({
            where: { placeId: { in: cachedIds } },
            select: { placeId: true, psiScore: true, psiDesktopScore: true },
          }),
        ]);

        if (!locResult.ok) return (locResult as { ok: false; error: Response }).error;
        const psiMap = new Map((psiRows as Array<{placeId:string; psiScore:number|null; psiDesktopScore:number|null}>).map((r) => [r.placeId, r]));
        const enriched = results.map((r) => {
          const p = psiMap.get(r.id as string);
          return { ...r, psiScore: p?.psiScore ?? undefined, psiDesktopScore: p?.psiDesktopScore ?? undefined };
        });
        return NextResponse.json({
          businesses: enriched,
          total: enriched.length,
          isGuest: false,
          cached: true,
          cachedAt: cached.createdAt.toISOString(),
        });
      }
    }

    // ── Cache miss — proceed with Google Places API ──
    let resultsLimit = 20;
    let searchMeta: {
      searchesRemaining?: number;
      searchesUsed?: number;
      searchesLimit?: number;
      plan?: string;
    } = {};

    let guestCount = 0;
    if (isGuest) {
      const g = checkGuestSearch(req, (await getSiteSettings()).guestSearchesPerDay);
      if (!g.ok) {
        return NextResponse.json(
          { code: 'GUEST_LIMIT', error: 'You have used your free searches for today. Create a free account to keep going.' },
          { status: 402 },
        );
      }
      guestCount = g.next;
      resultsLimit = 20;
    } else {
      const usage = await checkAndIncrementSearch(req);
      if (!usage.ok) return usage.error!;

      if (location || country) {
        const locCheck = await checkLocationRestriction(
          usage.userId!, usage.plan!,
          (location as string) || '',
          (country as string) || undefined,
        );
        if (!locCheck.ok) return locCheck.error!;
      }
      resultsLimit = usage.resultsPerSearch ?? 20;
      searchMeta = {
        searchesRemaining: usage.remaining,
        searchesUsed:      usage.used,
        searchesLimit:     usage.limit,
        plan:              usage.plan,
      };
    }

    const maxPages = resultsLimit === Infinity ? 3 : Math.ceil(resultsLimit / 20);
    const data = await searchPlaces({ query: q, lat, lng, radius, maxPages });

    const pagesUsed = Math.min(maxPages, Math.ceil((data.places?.length ?? 0) / 20) || 1);
    if (userId) void logGooglePlacesReqs(userId, pagesUsed);

    const allBusinesses = (data.places || []).filter((place: unknown) => !cc || inCountry(place, cc)).map((place: unknown) => {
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

    const businesses = resultsLimit === Infinity
      ? allBusinesses
      : allBusinesses.slice(0, resultsLimit);

    // ── Write to cache + proprietary SMB database (fire-and-forget) ──
    if (userId && businesses.length > 0) {
      void (async () => {
        try {
          const now = new Date();
          const cityFromQuery = (location as string | undefined) ?? '';
          const countryCode = (country as string | undefined) ?? 'NG';
          await Promise.all([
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
              })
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
        } catch { /* never block the response */ }
      })();
    }

    // Inject any previously-checked PSI scores (fast indexed lookup)
    const freshIds = businesses.map((b) => b.id as string).filter(Boolean);
    const psiRows = freshIds.length > 0
      ? await prisma.cachedBusiness.findMany({
          where: { placeId: { in: freshIds } },
          select: { placeId: true, psiScore: true, psiDesktopScore: true },
        })
      : [];
    const psiMap = new Map(psiRows.map((r) => [r.placeId, r]));
    const businessesWithPsi = businesses.map((b) => {
      const p = psiMap.get(b.id as string);
      return { ...b, psiScore: p?.psiScore ?? undefined, psiDesktopScore: p?.psiDesktopScore ?? undefined };
    });

    // The new signed-out experience asks for a preview: a few real results, the rest withheld until sign-up.
    const preview = isGuest && guestPreview === true;
    const out = preview ? businessesWithPsi.slice(0, (await getSiteSettings()).guestPreviewResults) : businessesWithPsi;
    const res = NextResponse.json({
      businesses: out,
      total: out.length,
      ...(preview ? { guestFound: businessesWithPsi.length, guestHidden: businessesWithPsi.length - out.length } : {}),
      isGuest,
      cached: false,
      unlimitedResults: resultsLimit === Infinity,
      resultsLimit: resultsLimit === Infinity ? null : resultsLimit,
      ...searchMeta,
    });
    if (isGuest) setGuestCookie(res, guestCount);
    return res;
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : 'Unknown error';
    console.error('[/api/search]', msg);
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
