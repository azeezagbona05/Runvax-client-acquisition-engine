const KEYS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term'] as const;
export type Attr = Record<string, string>;

/** Remembers where the visitor arrived from for this tab, so a reload or a click within the page does not lose it. */
export function readAttribution(slug: string): Attr {
  const k = `cp_attr_${slug}`;
  try {
    const q = new URLSearchParams(window.location.search); const fresh: Attr = {};
    for (const u of KEYS) { const v = q.get(u); if (v) fresh[u] = v.slice(0, 100); }
    const saved = JSON.parse(sessionStorage.getItem(k) || 'null') as Attr | null;
    if (Object.keys(fresh).length || !saved) {
      const a: Attr = { ...fresh, referrer: document.referrer && !document.referrer.startsWith(window.location.origin) ? document.referrer.slice(0, 500) : '' };
      sessionStorage.setItem(k, JSON.stringify(a)); return a;
    }
    return saved;
  } catch { return {}; }
}
