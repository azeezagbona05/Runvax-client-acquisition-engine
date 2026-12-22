/**
 * Pure rules for saved lead lists: what a saved prospect looks like, how two records are recognised as the same one, how they merge
 * without a weaker fact overwriting a stronger one, and which saved contacts may go into a campaign.
 */
export type ItemKind = 'business' | 'person';
export type EmailState = 'verified' | 'unverified' | 'invalid';
export type EmailBasis = 'published' | 'inferred' | 'guess' | 'provider';

export interface ListItemInput {
  kind: ItemKind; name: string; title?: string; company?: string; domain?: string; website?: string;
  email?: string; emailStatus?: EmailState; emailBasis?: EmailBasis; phone?: string; address?: string;
  /** Only ever a URL a data provider or the person's own site supplied: it is never searched for or scraped. */
  linkedinUrl?: string; source: string; sourceRef?: string;
}

const clip = (v: unknown, n: number): string | undefined => (typeof v === 'string' && v.trim() ? v.replace(/\s+/g, ' ').trim().slice(0, n) : undefined);
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const key = (s?: string) => (s ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

export function normalizeLinkedIn(raw?: string): string | undefined {
  if (!raw) return undefined;
  try {
    const u = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
    if (!/(^|\.)linkedin\.com$/i.test(u.hostname)) return undefined;
    const m = u.pathname.match(/^\/(in|company)\/([^/?#]+)/i);
    return m ? `https://www.linkedin.com/${m[1].toLowerCase()}/${decodeURIComponent(m[2]).toLowerCase()}` : undefined;
  } catch { return undefined; }
}
export const normalizeDomain = (raw?: string): string | undefined => {
  if (!raw) return undefined;
  try { return new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`).hostname.replace(/^www\./, '').toLowerCase() || undefined; } catch { return undefined; }
};

/** A clean item, or null when it has no name or cannot be told apart from other records. */
export function sanitizeItem(raw: unknown): ListItemInput | null {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const name = clip(o.name, 160);
  if (!name) return null;
  const email = clip(o.email, 190)?.toLowerCase();
  const website = clip(o.website, 255);
  const item: ListItemInput = {
    kind: o.kind === 'person' ? 'person' : 'business', name, title: clip(o.title, 160), company: clip(o.company, 160),
    domain: normalizeDomain(clip(o.domain, 190) ?? website), website, email: email && EMAIL_RE.test(email) ? email : undefined,
    emailStatus: o.emailStatus === 'verified' || o.emailStatus === 'invalid' ? o.emailStatus : o.emailStatus === 'unverified' ? 'unverified' : undefined,
    emailBasis: (['published', 'inferred', 'guess', 'provider'] as const).find((b) => b === o.emailBasis),
    phone: clip(o.phone, 40), address: clip(o.address, 255), linkedinUrl: normalizeLinkedIn(clip(o.linkedinUrl, 255)),
    source: clip(o.source, 24) ?? 'manual', sourceRef: clip(o.sourceRef, 120),
  };
  if (item.email && !item.emailStatus) item.emailStatus = 'unverified'; // a found address is never assumed verified
  if (!item.email) { item.emailStatus = undefined; item.emailBasis = undefined; }
  return dedupeKeys(item).length ? item : null;
}

/** Every identifier this record can be matched on, strongest first. A name alone is never one: two people can share a name. */
export function dedupeKeys(i: ListItemInput): string[] {
  const keys: string[] = [];
  if (i.linkedinUrl) keys.push(`li:${i.linkedinUrl}`);
  if (i.email) keys.push(`em:${i.email}`);
  if (i.sourceRef) keys.push(`ref:${i.source}:${i.sourceRef}`);
  if (i.kind === 'person') {
    if (i.domain || i.company) keys.push(`pn:${key(i.name)}|${i.domain ?? key(i.company)}`);
  } else {
    if (i.domain) keys.push(`dm:${i.domain}`);
    if (i.address) keys.push(`bn:${key(i.name)}|${key(i.address)}`);
  }
  return keys;
}
export const primaryKey = (i: ListItemInput): string => dedupeKeys(i)[0];

const STATE_RANK: Record<string, number> = { verified: 3, invalid: 3, unverified: 1 };
const BASIS_RANK: Record<string, number> = { published: 3, provider: 3, inferred: 2, guess: 1 };

/** Existing information wins unless the new record is clearly better; blanks are filled; an email check result is never downgraded. */
export function mergeItem(existing: ListItemInput, incoming: ListItemInput): ListItemInput {
  const out: ListItemInput = { ...existing };
  for (const f of ['title', 'company', 'domain', 'website', 'phone', 'address', 'linkedinUrl', 'sourceRef'] as const) if (!out[f] && incoming[f]) out[f] = incoming[f];
  if (incoming.email) {
    if (!existing.email) { out.email = incoming.email; out.emailStatus = incoming.emailStatus; out.emailBasis = incoming.emailBasis; }
    else if (existing.email === incoming.email) {
      if ((STATE_RANK[incoming.emailStatus ?? ''] ?? 0) > (STATE_RANK[existing.emailStatus ?? ''] ?? 0)) out.emailStatus = incoming.emailStatus;
      if ((BASIS_RANK[incoming.emailBasis ?? ''] ?? 0) > (BASIS_RANK[existing.emailBasis ?? ''] ?? 0)) out.emailBasis = incoming.emailBasis;
    } else {
      const score = (s?: string, b?: string) => (STATE_RANK[s ?? ''] ?? 0) * 10 + (BASIS_RANK[b ?? ''] ?? 0);
      if (score(incoming.emailStatus, incoming.emailBasis) > score(existing.emailStatus, existing.emailBasis)) { out.email = incoming.email; out.emailStatus = incoming.emailStatus; out.emailBasis = incoming.emailBasis; }
    }
  }
  return out;
}

/** Contacts of a list that may be added to a campaign. Verified always; unverified only when the sender chooses; invalid never. */
export function campaignContacts(items: Array<Pick<ListItemInput, 'email' | 'emailStatus' | 'name' | 'company' | 'website' | 'kind'>>, includeUnverified: boolean) {
  const out: Array<{ email: string; name?: string; business?: string; website?: string }> = [];
  let skipped = 0;
  for (const i of items) {
    const ok = !!i.email && i.emailStatus !== 'invalid' && (i.emailStatus === 'verified' || includeUnverified);
    if (!ok) { skipped++; continue; }
    out.push({ email: i.email!, ...(i.kind === 'person' ? { name: i.name } : {}), business: i.kind === 'person' ? i.company : i.name, ...(i.website ? { website: i.website } : {}) });
  }
  return { contacts: out, skipped };
}

const cell = (v: unknown) => { const s = v == null ? '' : String(v); const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s; return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe; };
/** CSV for download. Cells that start like a formula are neutralised so a saved name cannot run in a spreadsheet. */
export function itemsToCsv(items: Array<ListItemInput & { discoveredAt?: Date | string }>): string {
  const head = ['type', 'name', 'title', 'company', 'website', 'email', 'email_status', 'email_basis', 'phone', 'address', 'linkedin', 'source', 'found'];
  return [head, ...items.map((i) => [i.kind, i.name, i.title, i.company, i.website, i.email, i.emailStatus, i.emailBasis, i.phone, i.address, i.linkedinUrl, i.source, i.discoveredAt ? new Date(i.discoveredAt).toISOString().slice(0, 10) : ''])].map((r) => r.map(cell).join(',')).join('\r\n');
}
