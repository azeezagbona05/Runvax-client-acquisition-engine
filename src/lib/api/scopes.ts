/**
 * Public API scopes. A key only ever gets scopes that are `available` (an endpoint that exists and was reviewed backs them).
 * Planned scopes are listed so the dashboard can show the roadmap, but they can never be granted or stored.
 */
export interface ScopeInfo { id: string; label: string; description: string; available: boolean }

export const SCOPES: ScopeInfo[] = [
  { id: 'content:read', label: 'Read published content', description: 'Published articles, categories, tags and public content settings.', available: true },
  { id: 'content:report', label: 'Report publishing results', description: 'A connected website says which articles it posted and where.', available: true },
  { id: 'leads:read', label: 'Read leads', description: 'Planned. No endpoint yet.', available: false },
  { id: 'leads:write', label: 'Create and update leads', description: 'Planned. No endpoint yet.', available: false },
  { id: 'contacts:read', label: 'Read contacts', description: 'Planned. No endpoint yet.', available: false },
  { id: 'contacts:write', label: 'Create and update contacts', description: 'Planned. No endpoint yet.', available: false },
  { id: 'companies:read', label: 'Read companies', description: 'Planned. No endpoint yet.', available: false },
  { id: 'appointments:read', label: 'Read appointments', description: 'Planned. No endpoint yet.', available: false },
  { id: 'appointments:write', label: 'Manage appointments', description: 'Planned. No endpoint yet.', available: false },
  { id: 'campaigns:read', label: 'Read campaigns', description: 'Planned. No endpoint yet.', available: false },
  { id: 'agents:execute', label: 'Run agents', description: 'Planned. No endpoint yet.', available: false },
];

const AVAILABLE = new Set(SCOPES.filter((s) => s.available).map((s) => s.id));
export const availableScopes = () => SCOPES.filter((s) => s.available).map((s) => s.id);

/** Keys made before scopes existed could only read content, so that is what a NULL scope list means. Never "everything". */
export const LEGACY_SCOPES = ['content:read'];

/** The scopes a stored key holds. Unknown or no-longer-available entries are dropped, so a typo or old row can never widen access. */
export function effectiveScopes(stored: unknown): string[] {
  if (stored == null) return [...LEGACY_SCOPES];
  if (!Array.isArray(stored)) return [];
  return stored.filter((s): s is string => typeof s === 'string' && AVAILABLE.has(s));
}

/** Validates a requested scope list for a new key. At least one, only available ones, no duplicates. */
export function parseRequestedScopes(v: unknown): { ok: true; scopes: string[] } | { ok: false; error: string } {
  if (v === undefined) return { ok: true, scopes: [...LEGACY_SCOPES] };
  if (!Array.isArray(v) || v.some((s) => typeof s !== 'string')) return { ok: false, error: 'Scopes must be a list of scope names.' };
  const uniq = Array.from(new Set(v as string[]));
  const bad = uniq.filter((s) => !AVAILABLE.has(s));
  if (bad.length) return { ok: false, error: `These scopes are not available: ${bad.slice(0, 5).join(', ')}.` };
  if (!uniq.length) return { ok: false, error: 'Choose at least one permission for this key.' };
  return { ok: true, scopes: uniq };
}

export const MAX_EXPIRY_DAYS = 730;

/** An optional expiry (ISO date). Must be in the future and within two years. null/undefined/'' means the key does not expire. */
export function parseExpiry(v: unknown, now = Date.now()): { ok: true; at: Date | null } | { ok: false; error: string } {
  if (v === undefined || v === null || v === '') return { ok: true, at: null };
  if (typeof v !== 'string') return { ok: false, error: 'Expiry must be a date.' };
  const t = Date.parse(v);
  if (Number.isNaN(t)) return { ok: false, error: 'Expiry is not a valid date.' };
  if (t <= now) return { ok: false, error: 'Expiry must be in the future.' };
  if (t > now + MAX_EXPIRY_DAYS * 86_400_000) return { ok: false, error: `Keys can last at most ${MAX_EXPIRY_DAYS} days.` };
  return { ok: true, at: new Date(t) };
}

export const hasScope = (held: string[], need: string) => held.includes(need);
