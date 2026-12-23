/**
 * Keeps secrets and bulky or private values out of the activity log. Every metadata / before / after object passes through here
 * on the way in, so a careless call site cannot leak a password, token, API key, cookie or card number.
 */
const SECRET_KEY = /pass(word|wd|phrase)?|secret|token|api[-_]?key|apikey|authorization|cookie|session|credential|private|bearer|signature|otp|pin$|cvv|card|iban|account[-_]?number|^key$|hash|salt|sealed/i;
// Names that look secret but are safe references (identifiers, prefixes, counts).
const SAFE_KEY = /^(keyId|keyPrefix|prefix|apiKeyId|tokenCount|sessions|sessionsRevoked|cardBrand|last4|passwordChanged|hasPassword|keys|scopes)$/i;
const VALUE_SECRET = /(sk|pk|rk|rvx|whsec|ghp|xox[bap])[-_][A-Za-z0-9_-]{16,}|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,}|Bearer\s+[A-Za-z0-9._~+/-]{12,}/;
const MAX_STRING = 300, MAX_ITEMS = 30, MAX_DEPTH = 4, MAX_BYTES = 8000;

function clean(v: unknown, depth: number): unknown {
  if (v === null || v === undefined) return null;
  if (typeof v === 'string') return VALUE_SECRET.test(v) ? '[redacted]' : v.length > MAX_STRING ? `${v.slice(0, MAX_STRING)}…` : v;
  if (typeof v === 'number' || typeof v === 'boolean') return v;
  if (v instanceof Date) return v.toISOString();
  if (depth >= MAX_DEPTH) return '[truncated]';
  if (Array.isArray(v)) return v.slice(0, MAX_ITEMS).map((x) => clean(x, depth + 1));
  if (typeof v === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, val] of Object.entries(v as Record<string, unknown>).slice(0, MAX_ITEMS)) out[k] = SECRET_KEY.test(k) && !SAFE_KEY.test(k) ? '[redacted]' : clean(val, depth + 1);
    return out;
  }
  return String(v).slice(0, 80);
}

/** Returns a safe, size-capped copy, or undefined when there is nothing to store. */
export function redact(v: unknown): Record<string, unknown> | undefined {
  if (v === null || v === undefined) return undefined;
  const c = clean(v, 0);
  const obj = c && typeof c === 'object' && !Array.isArray(c) ? (c as Record<string, unknown>) : { value: c };
  if (!Object.keys(obj).length) return undefined;
  return JSON.stringify(obj).length > MAX_BYTES ? { note: 'Details were too large to store.', keys: Object.keys(obj).slice(0, 20) } : obj;
}

/** Only the fields that actually changed, so "before / after" shows what moved instead of a whole record. */
export function diff(before: Record<string, unknown> | null | undefined, after: Record<string, unknown> | null | undefined, fields?: string[]): { before: Record<string, unknown>; after: Record<string, unknown> } | null {
  const b: Record<string, unknown> = {}, a: Record<string, unknown> = {};
  const keys = fields ?? Array.from(new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})]));
  for (const k of keys) {
    const x = (before ?? {})[k], y = (after ?? {})[k];
    if (JSON.stringify(x) !== JSON.stringify(y)) { b[k] = x ?? null; a[k] = y ?? null; }
  }
  return Object.keys(a).length ? { before: b, after: a } : null;
}
