/** Naira per US dollar, for DISPLAY only. Charges are always NGN. Cached 12 hours; null when unknown, and then only naira is shown. */
const TTL = 12 * 3600_000;
let cache: { rate: number; at: number } | null = null;

export async function ngnPerUsd(): Promise<{ rate: number; asOf: string } | null> {
  if (!cache || Date.now() - cache.at > TTL) {
    try {
      const r = await fetch('https://open.er-api.com/v6/latest/USD', { signal: AbortSignal.timeout(4000), next: { revalidate: 43_200 } } as RequestInit);
      const rate = Number(((await r.json()) as { rates?: { NGN?: number } }).rates?.NGN);
      if (rate > 100 && rate < 100_000) cache = { rate, at: Date.now() };
    } catch { /* keep the last rate, if any */ }
  }
  // A rate more than 3 days old is not shown.
  return cache && Date.now() - cache.at < 6 * TTL ? { rate: cache.rate, asOf: new Date(cache.at).toISOString() } : null;
}
