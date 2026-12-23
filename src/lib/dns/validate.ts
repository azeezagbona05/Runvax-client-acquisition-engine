import net from 'node:net';

/**
 * DNS record validation. Pure: no network, no database. Used before anything is saved or sent to a DNS provider.
 * Names are relative to the zone ("@" = the domain itself, "www", "_dmarc") or a full name inside the zone; both are normalised to relative.
 */
export const RECORD_TYPES = ['A', 'AAAA', 'CNAME', 'MX', 'TXT', 'SRV'] as const;
export type RecordType = (typeof RECORD_TYPES)[number];
export const MIN_TTL = 60, MAX_TTL = 86_400, DEFAULT_TTL = 3600;

export interface DnsRecordInput { type: string; name: string; value: string; ttl?: number; priority?: number; weight?: number; port?: number }
export interface DnsRecord { type: RecordType; name: string; value: string; ttl: number; priority?: number; weight?: number; port?: number }
export type Validated = { ok: true; record: DnsRecord; warnings: string[] } | { ok: false; errors: string[] };

const LABEL = /^[a-z0-9_]([a-z0-9_-]{0,61}[a-z0-9_])?$/;
const int = (v: unknown, lo: number, hi: number) => typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi;

/** A host name (no trailing dot needed). Returns the lowercase name without a trailing dot, or null. IP addresses are not host names. */
export function normalizeHost(v: string, opts: { allowWildcard?: boolean } = {}): string | null {
  const h = v.trim().toLowerCase().replace(/\.$/, '');
  if (!h || h.length > 253 || net.isIP(h)) return null;
  const labels = h.split('.');
  for (let i = 0; i < labels.length; i++) {
    const l = labels[i];
    if (l === '*' && i === 0 && opts.allowWildcard && labels.length > 1) continue;
    if (!LABEL.test(l)) return null;
  }
  return h;
}

/** A target that must be a real, dotted host name (CNAME/MX/SRV targets). */
const target = (v: string) => { const h = normalizeHost(v); return h && h.includes('.') ? h : null; };

/**
 * Relative owner name inside `zone`: "@", "www", "_dmarc", "a.b". Zone-file rules: a name ending in a dot is absolute and must sit inside the zone
 * ("www.example.com." -> "www"); a name without one is already relative; a full name written without the dot ("www.example.com") is accepted when it ends with the zone.
 */
export function relativeName(name: string, zone: string): string | null {
  const z = zone.trim().toLowerCase().replace(/\.$/, '');
  const raw = name.trim().toLowerCase();
  const absolute = raw.endsWith('.');
  let n = absolute ? raw.slice(0, -1) : raw;
  if (n === '' || n === '@' || n === z) return '@';
  if (n.endsWith('.' + z)) n = n.slice(0, -(z.length + 1));
  else if (absolute) return null;
  return normalizeHost(n, { allowWildcard: true });
}

export const isPrivateOrReserved = (ip: string): boolean => {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
  }
  const l = ip.toLowerCase();
  return l === '::' || l === '::1' || l.startsWith('fe80:') || l.startsWith('fc') || l.startsWith('fd') || l.startsWith('ff');
};

/** Splits TXT text into DNS character-strings of at most 255 bytes. */
export const chunkTxt = (v: string): string[] => v.match(/[\s\S]{1,255}/g) ?? [''];
export const MAX_TXT = 2048;

/** Checks an SPF value: starts v=spf1, ends in an "all" (or redirect=), uses known mechanisms, and stays within the 10-DNS-lookup limit (counted from what is written here). */
export function checkSpf(v: string): { errors: string[]; warnings: string[]; lookups: number } {
  const errors: string[] = [], warnings: string[] = [];
  const parts = v.trim().split(/\s+/);
  if (parts[0].toLowerCase() !== 'v=spf1') return { errors: ['SPF must start with "v=spf1".'], warnings, lookups: 0 };
  let lookups = 0, hasAll = false;
  for (const raw of parts.slice(1)) {
    const t = raw.replace(/^[+\-~?]/, '').toLowerCase();
    if (t === 'all') { hasAll = true; if (raw.startsWith('+') || raw === 'all') warnings.push('"+all" lets anyone send as this domain. Use "~all" or "-all".'); continue; }
    if (t.startsWith('redirect=')) { hasAll = true; lookups++; continue; }
    if (t.startsWith('include:')) { lookups++; if (!normalizeHost(t.slice(8))) errors.push(`"${raw}" does not name a valid domain.`); continue; }
    if (t === 'a' || t === 'mx' || t.startsWith('a:') || t.startsWith('mx:') || t.startsWith('exists:') || t === 'ptr' || t.startsWith('ptr:')) { lookups++; if (t.startsWith('ptr')) warnings.push('"ptr" is discouraged.'); continue; }
    if (t.startsWith('ip4:')) { const [ip, len] = t.slice(4).split('/'); if (!net.isIPv4(ip) || (len !== undefined && !int(Number(len), 0, 32))) errors.push(`"${raw}" is not a valid IPv4 address or range.`); continue; }
    if (t.startsWith('ip6:')) { const [ip, len] = t.slice(4).split('/'); if (!net.isIPv6(ip) || (len !== undefined && !int(Number(len), 0, 128))) errors.push(`"${raw}" is not a valid IPv6 address or range.`); continue; }
    if (t.startsWith('exp=')) continue;
    errors.push(`"${raw}" is not a valid SPF term.`);
  }
  if (!hasAll) errors.push('SPF should end with "~all" or "-all".');
  if (lookups > 10) errors.push(`This SPF needs ${lookups} DNS lookups; the limit is 10, and receivers will reject it.`);
  return { errors, warnings, lookups };
}

export function checkDmarc(v: string): { errors: string[]; warnings: string[] } {
  const errors: string[] = [], warnings: string[] = [];
  const tags = new Map<string, string>();
  const parts = v.split(';').map((p) => p.trim()).filter(Boolean);
  if (!parts[0] || parts[0].replace(/\s/g, '').toLowerCase() !== 'v=dmarc1') return { errors: ['DMARC must start with "v=DMARC1;".'], warnings };
  for (const p of parts.slice(1)) { const i = p.indexOf('='); if (i < 1) { errors.push(`"${p}" is not a tag=value pair.`); continue; } tags.set(p.slice(0, i).trim().toLowerCase(), p.slice(i + 1).trim()); }
  const pol = tags.get('p');
  if (!pol) errors.push('DMARC needs a policy: p=none, p=quarantine or p=reject.');
  else if (!['none', 'quarantine', 'reject'].includes(pol.toLowerCase())) errors.push(`Policy "${pol}" is not valid.`);
  else if (pol.toLowerCase() === 'none') warnings.push('p=none only monitors. Move to quarantine or reject once reports look clean.');
  const sp = tags.get('sp'); if (sp && !['none', 'quarantine', 'reject'].includes(sp.toLowerCase())) errors.push(`Subdomain policy "${sp}" is not valid.`);
  const pct = tags.get('pct'); if (pct !== undefined && !int(Number(pct), 0, 100)) errors.push('pct must be a whole number from 0 to 100.');
  for (const k of ['rua', 'ruf']) {
    const val = tags.get(k); if (!val) continue;
    for (const u of val.split(',')) if (!/^mailto:[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/i.test(u.trim())) errors.push(`${k} must be mailto: addresses ("${u.trim()}" is not).`);
  }
  return { errors, warnings };
}

export function checkDkim(v: string): { errors: string[] } {
  const tags = new Map(v.split(';').map((p) => p.trim()).filter(Boolean).map((p) => { const i = p.indexOf('='); return [p.slice(0, i).trim().toLowerCase(), p.slice(i + 1).trim()] as const; }));
  const errors: string[] = [];
  if ((tags.get('v') ?? 'DKIM1').toUpperCase() !== 'DKIM1') errors.push('DKIM version must be DKIM1.');
  const p = tags.get('p');
  if (p === undefined) errors.push('A DKIM record needs a public key (p=).');
  else if (p !== '' && !/^[A-Za-z0-9+/=\s]{40,}$/.test(p)) errors.push('The DKIM public key (p=) does not look like a base64 key. Copy it exactly from your email provider.');
  return { errors };
}

/** Validates one record and returns its normalised form. `zone` is the domain the record belongs to. */
export function validateRecord(input: DnsRecordInput, zone: string): Validated {
  const errors: string[] = [], warnings: string[] = [];
  const type = String(input.type ?? '').toUpperCase() as RecordType;
  if (!(RECORD_TYPES as readonly string[]).includes(type)) return { ok: false, errors: [`Record type must be one of ${RECORD_TYPES.join(', ')}.`] };
  const name = relativeName(String(input.name ?? ''), zone);
  if (name === null) errors.push('The name is not valid for this domain. Use "@" for the domain itself, or a name like "www" or "_dmarc".');
  const ttl = input.ttl ?? DEFAULT_TTL;
  if (!int(ttl, MIN_TTL, MAX_TTL)) errors.push(`TTL must be a whole number of seconds from ${MIN_TTL} to ${MAX_TTL}.`);
  let value = String(input.value ?? '').trim();
  const rec: DnsRecord = { type, name: name ?? '', value, ttl: int(ttl, MIN_TTL, MAX_TTL) ? ttl : DEFAULT_TTL };

  switch (type) {
    case 'A': if (!net.isIPv4(value)) errors.push('An A record needs an IPv4 address like 203.0.113.10.'); else if (isPrivateOrReserved(value)) warnings.push('This address is private or reserved, so it will not work on the public internet.'); break;
    case 'AAAA': if (!net.isIPv6(value)) errors.push('An AAAA record needs an IPv6 address.'); else if (isPrivateOrReserved(value)) warnings.push('This address is private or reserved, so it will not work on the public internet.'); break;
    case 'CNAME': {
      if (name === '@') errors.push('A CNAME cannot be set on the bare domain. Use A/AAAA records there, or a CNAME on "www".');
      const t = target(value); if (!t) errors.push('A CNAME must point to a host name like "target.example.net" (not an IP address).'); else value = t;
      break;
    }
    case 'MX': {
      const t = target(value); if (!t) errors.push('An MX record must point to a mail host name (not an IP address).'); else value = t;
      if (!int(input.priority, 0, 65535)) errors.push('MX priority must be a whole number from 0 to 65535.'); else rec.priority = input.priority;
      break;
    }
    case 'SRV': {
      if (name !== null && !/^_[a-z0-9-]+\._(tcp|udp|tls)(\.|$)/.test(name)) errors.push('An SRV name looks like "_service._tcp" (for example "_sip._tcp").');
      const t = value === '.' ? '.' : target(value); if (!t) errors.push('An SRV target must be a host name, or "." for "no service".'); else value = t;
      for (const [k, lo] of [['priority', 0], ['weight', 0], ['port', 1]] as const) { const v = input[k]; if (!int(v, lo, 65535)) errors.push(`SRV ${k} must be a whole number from ${lo} to 65535.`); else rec[k] = v; }
      break;
    }
    case 'TXT': {
      value = value.replace(/^"([\s\S]*)"$/, '$1');
      if (!value) errors.push('A TXT record cannot be empty.');
      else if (value.length > MAX_TXT) errors.push(`TXT values can be at most ${MAX_TXT} characters.`);
      else if (/[\u0000-\u001f]/.test(value)) errors.push('TXT values cannot contain control characters.');
      else {
        if (/^v=spf1\b/i.test(value)) { if (name !== '@') warnings.push('SPF normally belongs on the bare domain ("@").'); const s = checkSpf(value); errors.push(...s.errors); warnings.push(...s.warnings); }
        else if (/^v=dmarc1\b/i.test(value)) { if (name !== '_dmarc') errors.push('A DMARC record must be named "_dmarc".'); const d = checkDmarc(value); errors.push(...d.errors); warnings.push(...d.warnings); }
        else if (name !== null && /(^|\.)_domainkey$/.test(name) && !name.startsWith('_domainkey')) errors.push(...checkDkim(value).errors);
        else if (name === '_dmarc') errors.push('The "_dmarc" name must hold a DMARC record starting "v=DMARC1;".');
        if (value.length > 255) warnings.push('Longer than 255 characters: it will be stored as several strings, which is normal for DKIM keys.');
      }
      break;
    }
  }
  rec.value = value;
  return errors.length ? { ok: false, errors } : { ok: true, record: rec, warnings };
}

const key = (r: Pick<DnsRecord, 'type' | 'name' | 'value' | 'priority' | 'port' | 'weight'>) => `${r.type}|${r.name}|${r.value.toLowerCase()}|${r.priority ?? ''}|${r.weight ?? ''}|${r.port ?? ''}`;

/** Rules that depend on the other records in the zone. `next` is the record being added or changed, `existing` is everything else already there. */
export function checkAgainstZone(next: DnsRecord, existing: DnsRecord[]): string[] {
  const errors: string[] = [], same = existing.filter((r) => r.name === next.name);
  if (existing.some((r) => key(r) === key(next))) errors.push('This exact record already exists.');
  if (next.type === 'CNAME') { if (same.length) errors.push(`"${next.name}" already has ${same[0].type} records, and a CNAME cannot share a name with any other record.`); }
  else if (same.some((r) => r.type === 'CNAME')) errors.push(`"${next.name}" is a CNAME, and no other record can share that name. Remove the CNAME first.`);
  if (next.type === 'TXT' && /^v=spf1\b/i.test(next.value) && same.some((r) => r.type === 'TXT' && /^v=spf1\b/i.test(r.value))) errors.push('There is already an SPF record on this name. A domain must have only one; edit it instead.');
  if (next.type === 'TXT' && next.name === '_dmarc' && same.some((r) => r.type === 'TXT')) errors.push('There is already a DMARC record. A domain must have only one; edit it instead.');
  return errors;
}

/** Whole-zone problems, for a status panel. */
export function auditZone(records: DnsRecord[]): string[] {
  const out: string[] = [], by = new Map<string, DnsRecord[]>();
  for (const r of records) by.set(r.name, [...(by.get(r.name) ?? []), r]);
  by.forEach((rs, name) => {
    if (rs.some((r) => r.type === 'CNAME') && rs.length > 1) out.push(`"${name}" has a CNAME alongside other records.`);
    if (rs.filter((r) => r.type === 'TXT' && /^v=spf1\b/i.test(r.value)).length > 1) out.push(`"${name}" has more than one SPF record; receivers will treat SPF as failed.`);
  });
  return out;
}

export interface Risk { critical: boolean; reason?: string }
const VERIFY = /^(google-site-verification=|ms=ms|facebook-domain-verification=|apple-domain-verification=|runvax-verification=|zoho-verification=|atlassian-domain-verification=)/i;

/** Records whose deletion can take down a website or stop email from being delivered or trusted. The UI must ask for explicit confirmation first. */
export function deletionRisk(r: DnsRecord, all: DnsRecord[] = []): Risk {
  if (r.type === 'MX') return { critical: true, reason: 'Deleting a mail route can stop the domain from receiving email.' };
  if (r.type === 'TXT' && /^v=spf1\b/i.test(r.value)) return { critical: true, reason: 'SPF tells receivers who may send as this domain. Without it, your email is more likely to land in spam.' };
  if (r.type === 'TXT' && r.name === '_dmarc') return { critical: true, reason: 'DMARC protects the domain from being impersonated.' };
  if (/(^|\.)_domainkey$/.test(r.name) && (r.type === 'TXT' || r.type === 'CNAME')) return { critical: true, reason: 'DKIM signs outgoing email. Deleting it makes new mail fail authentication.' };
  if (r.type === 'TXT' && VERIFY.test(r.value)) return { critical: true, reason: 'A provider uses this to confirm you own the domain. Removing it can disconnect the service.' };
  if ((r.type === 'A' || r.type === 'AAAA') && r.name === '@') return { critical: true, reason: 'This points your bare domain at your website.' };
  if (r.name === 'www' && (r.type === 'CNAME' || r.type === 'A' || r.type === 'AAAA')) {
    return { critical: true, reason: 'This points www at your website.' };
  }
  if (r.type === 'SRV') return { critical: false };
  void all;
  return { critical: false };
}
