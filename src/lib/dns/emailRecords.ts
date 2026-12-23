import { checkDmarc, checkSpf, normalizeHost, validateRecord, type DnsRecord } from './validate';

/**
 * Builds the DNS records an organization needs to send and receive email on its own domain. Pure: no network.
 *
 * What this will and will NOT do:
 *  - It writes the records that are standard and known (SPF, DMARC, and the mail routes / SPF includes of Google Workspace and Microsoft 365).
 *  - It never invents a value only a provider can issue. DKIM public keys, Microsoft's tenant name, and the "prove you own this domain" tokens come
 *    from the provider's admin console; until they are supplied the item is returned with `needs` set and no record.
 *  - Owning a domain does not create a mailbox. MX records only route mail to a mailbox service the organization already pays for.
 *  - Every record produced here has passed `validateRecord`.
 */
export type MailboxHost = 'google' | 'microsoft' | 'none';
export type SenderKind = 'google' | 'microsoft' | { include: string };

export interface EmailSetup {
  domain: string;
  /** Where people's inboxes live (receiving mail). 'none' = this domain does not receive email through us. */
  mailbox?: MailboxHost;
  /** Services allowed to SEND as this domain. */
  senders?: SenderKind[];
  spfPolicy?: '~all' | '-all';
  /** DKIM records exactly as the sending provider shows them. */
  dkim?: Array<{ selector: string; type: 'TXT' | 'CNAME'; value?: string }>;
  dmarc?: { policy?: 'none' | 'quarantine' | 'reject'; rua?: string; pct?: number; subdomainPolicy?: 'none' | 'quarantine' | 'reject' };
  /** Provider-issued ownership tokens. */
  verification?: { google?: string; microsoft?: string };
  ttl?: number;
}

export type Purpose = 'mx' | 'spf' | 'dkim' | 'dmarc' | 'verify';
export interface Item { id: string; purpose: Purpose; title: string; record: DnsRecord | null; needs?: string; note: string }
export type Generated = { ok: true; items: Item[]; warnings: string[] } | { ok: false; errors: string[] };
export type Result = Generated;

const INCLUDE = { google: 'include:_spf.google.com', microsoft: 'include:spf.protection.outlook.com' } as const;
const MS_TOKEN = /^MS=ms\d{6,12}$/i;
const G_TOKEN = /^google-site-verification=[A-Za-z0-9_-]{20,100}$/;

/** Adds `includes` to an existing SPF value without dropping what is already allowed. Keeps the existing all-policy unless none exists. */
export function mergeSpf(existing: string | null, includes: string[], policy: '~all' | '-all' = '~all'): string {
  const parts = (existing ?? 'v=spf1').trim().split(/\s+/).filter(Boolean);
  const all = parts.find((p) => /^[+\-~?]?all$/i.test(p));
  const body = parts.filter((p) => p.toLowerCase() !== 'v=spf1' && p !== all);
  for (const inc of includes) if (!body.some((b) => b.toLowerCase() === inc.toLowerCase())) body.push(inc);
  return ['v=spf1', ...body, all ?? policy].join(' ');
}

export function generateEmailRecords(s: EmailSetup): Result {
  const domain = normalizeHost(s.domain);
  if (!domain || !domain.includes('.')) return { ok: false, errors: ['Enter a domain like example.com.'] };
  const ttl = s.ttl ?? 3600, errors: string[] = [], warnings: string[] = [], items: Item[] = [];
  const add = (it: Omit<Item, 'record'> & { rec?: Omit<DnsRecord, 'ttl'> & { ttl?: number } }) => {
    if (!it.rec) { items.push({ ...it, record: null }); return; }
    const v = validateRecord({ ...it.rec, ttl }, domain);
    if (!v.ok) { errors.push(...v.errors.map((e) => `${it.title}: ${e}`)); return; }
    warnings.push(...v.warnings.map((w) => `${it.title}: ${w}`));
    items.push({ ...it, record: v.record });
  };

  // 1. Domain ownership tokens (come from the provider)
  const mailbox = s.mailbox ?? 'none';
  if (mailbox === 'google' || s.verification?.google) {
    const t = s.verification?.google?.trim();
    if (!t) add({ id: 'verify-google', purpose: 'verify', title: 'Google Workspace domain verification', needs: 'The verification TXT value from Google Admin (it starts with google-site-verification=).', note: 'Google issues a different token for each domain; RUNVAX cannot guess it.' });
    else if (!G_TOKEN.test(t)) errors.push('Google verification must look like google-site-verification=… exactly as shown in Google Admin.');
    else add({ id: 'verify-google', purpose: 'verify', title: 'Google Workspace domain verification', rec: { type: 'TXT', name: '@', value: t }, note: 'Keep this record after Google confirms the domain.' });
  }
  if (mailbox === 'microsoft' || s.verification?.microsoft) {
    const t = s.verification?.microsoft?.trim();
    if (!t) add({ id: 'verify-microsoft', purpose: 'verify', title: 'Microsoft 365 domain verification', needs: 'The TXT value from the Microsoft 365 admin center (it looks like MS=ms12345678).', note: 'Microsoft issues a different token for each domain.' });
    else if (!MS_TOKEN.test(t)) errors.push('Microsoft verification must look like MS=ms12345678 exactly as shown in the Microsoft 365 admin center.');
    else add({ id: 'verify-microsoft', purpose: 'verify', title: 'Microsoft 365 domain verification', rec: { type: 'TXT', name: '@', value: t }, note: 'Keep this record after Microsoft confirms the domain.' });
  }

  // 2. Mail routes (receiving). Hosting a mailbox is a separate paid service; this only points mail at it.
  if (mailbox === 'google') add({ id: 'mx-google', purpose: 'mx', title: 'Google Workspace mail route', rec: { type: 'MX', name: '@', value: 'smtp.google.com', priority: 1 }, note: 'Routes incoming mail to Google Workspace. You need an active Workspace subscription with a mailbox on this domain; owning the domain does not create one. Remove any older MX records first.' });
  else if (mailbox === 'microsoft') add({ id: 'mx-microsoft', purpose: 'mx', title: 'Microsoft 365 mail route', rec: { type: 'MX', name: '@', value: `${domain.replace(/\./g, '-')}.mail.protection.outlook.com`, priority: 0 }, note: 'Routes incoming mail to Microsoft 365. Confirm the exact host in the Microsoft 365 admin center (Domains → DNS records) because Microsoft can differ per tenant. You need an active Microsoft 365 mailbox plan; owning the domain does not create one. Remove any older MX records first.' });

  // 3. SPF (who may send)
  const includes: string[] = [];
  for (const k of s.senders ?? []) {
    if (k === 'google' || k === 'microsoft') includes.push(INCLUDE[k]);
    else { const h = normalizeHost(k.include.replace(/^include:/i, '')); if (!h) errors.push(`"${k.include}" is not a valid domain for an SPF include.`); else includes.push(`include:${h}`); }
  }
  if (mailbox === 'google' && !includes.includes(INCLUDE.google)) includes.push(INCLUDE.google);
  if (mailbox === 'microsoft' && !includes.includes(INCLUDE.microsoft)) includes.push(INCLUDE.microsoft);
  if (includes.length || mailbox !== 'none') {
    const value = mergeSpf(null, includes, s.spfPolicy ?? '~all'), chk = checkSpf(value);
    if (chk.lookups > 7) warnings.push(`SPF: this uses ${chk.lookups} of the 10 allowed DNS lookups. Adding more senders may break it.`);
    add({ id: 'spf', purpose: 'spf', title: 'SPF', rec: { type: 'TXT', name: '@', value }, note: 'A domain can have only ONE SPF record. If this domain already has one, merge these includes into it (mergeSpf) instead of adding a second.' });
  }

  // 4. DKIM (public keys come from the sending provider)
  for (const d of s.dkim ?? []) {
    const sel = d.selector.trim().toLowerCase();
    if (!/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/.test(sel)) { errors.push(`DKIM selector "${d.selector}" is not valid.`); continue; }
    const title = `DKIM (${sel})`;
    if (!d.value?.trim()) add({ id: `dkim-${sel}`, purpose: 'dkim', title, needs: d.type === 'CNAME' ? 'The CNAME target your provider shows for this selector.' : 'The full DKIM public key record your provider shows (starts with v=DKIM1; k=rsa; p=…).', note: 'Only your sending provider can generate this value. Copy it exactly.' });
    else add({ id: `dkim-${sel}`, purpose: 'dkim', title, rec: { type: d.type, name: `${sel}._domainkey`, value: d.value.trim() }, note: 'Copied from your provider. Do not edit it; a single changed character makes signatures fail.' });
  }
  if ((s.senders?.length || mailbox !== 'none') && !(s.dkim?.length)) warnings.push('No DKIM record yet. Turn on DKIM in your email provider, then add the record it gives you; without DKIM, mail is more likely to be flagged.');

  // 5. DMARC. Defaults to monitor-only so nothing legitimate is blocked on day one.
  const dm = s.dmarc;
  if (dm) {
    const tags = [`v=DMARC1`, `p=${dm.policy ?? 'none'}`];
    if (dm.subdomainPolicy) tags.push(`sp=${dm.subdomainPolicy}`);
    if (dm.pct !== undefined) tags.push(`pct=${dm.pct}`);
    if (dm.rua) tags.push(`rua=mailto:${dm.rua.trim().replace(/^mailto:/i, '')}`);
    const value = tags.join('; '), c = checkDmarc(value);
    if (c.errors.length) errors.push(...c.errors.map((e) => `DMARC: ${e}`));
    else add({ id: 'dmarc', purpose: 'dmarc', title: 'DMARC', rec: { type: 'TXT', name: '_dmarc', value }, note: (dm.policy ?? 'none') === 'none' ? 'Monitoring only: nothing is blocked. After SPF and DKIM pass in your reports for a few weeks, move to quarantine, then reject.' : 'Enforcing: mail that fails SPF and DKIM alignment will be quarantined or rejected. Make sure every legitimate sender is covered first.' });
  } else warnings.push('No DMARC policy chosen. Adding "p=none" with a reporting address is a safe start.');

  return errors.length ? { ok: false, errors } : { ok: true, items, warnings };
}

export type CheckState = 'ok' | 'missing' | 'problem';
export interface Check { id: 'mx' | 'spf' | 'dkim' | 'dmarc'; state: CheckState; message: string }

/**
 * Reads a zone's records (the ones RUNVAX can see) and says what is in place. This checks the records, NOT delivery: it cannot prove mail
 * reaches inboxes, and for a domain whose DNS is hosted elsewhere it can only judge records someone has fetched or pasted in.
 */
export function assessEmailAuth(records: DnsRecord[]): Check[] {
  const out: Check[] = [];
  const mx = records.filter((r) => r.type === 'MX' && r.name === '@');
  out.push({ id: 'mx', state: mx.length ? 'ok' : 'missing', message: mx.length ? `Mail is routed to ${mx.map((m) => m.value).join(', ')}.` : 'No MX record: this domain cannot receive email. That is fine if it only sends.' });

  const spf = records.filter((r) => r.type === 'TXT' && r.name === '@' && /^v=spf1\b/i.test(r.value));
  if (!spf.length) out.push({ id: 'spf', state: 'missing', message: 'No SPF record.' });
  else if (spf.length > 1) out.push({ id: 'spf', state: 'problem', message: 'More than one SPF record. Receivers treat this as a failure; merge them into one.' });
  else { const c = checkSpf(spf[0].value); out.push(c.errors.length ? { id: 'spf', state: 'problem', message: c.errors[0] } : { id: 'spf', state: 'ok', message: `SPF present (${c.lookups}/10 lookups).` }); }

  const dkim = records.filter((r) => /\._domainkey$/.test(r.name) && (r.type === 'TXT' || r.type === 'CNAME'));
  out.push({ id: 'dkim', state: dkim.length ? 'ok' : 'missing', message: dkim.length ? `${dkim.length} DKIM record(s): ${dkim.map((d) => d.name.replace('._domainkey', '')).join(', ')}.` : 'No DKIM record found at a *._domainkey name. If your provider uses a selector we have not fetched, it may still exist.' });

  const dmarc = records.filter((r) => r.type === 'TXT' && r.name === '_dmarc');
  if (!dmarc.length) out.push({ id: 'dmarc', state: 'missing', message: 'No DMARC record.' });
  else { const c = checkDmarc(dmarc[0].value); out.push(c.errors.length ? { id: 'dmarc', state: 'problem', message: c.errors[0] } : { id: 'dmarc', state: 'ok', message: c.warnings[0] ?? 'DMARC present and enforcing.' }); }
  return out;
}
