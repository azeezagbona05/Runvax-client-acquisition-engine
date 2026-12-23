import { promises as dns } from 'node:dns';
import type { DnsRecord } from './validate';

/**
 * Real DNS lookups, to compare what an organization WANTS with what the public internet currently answers.
 * "found" means a resolver answered with the expected value just now. It does not mean every resolver in the world agrees yet (caches and TTLs),
 * so the UI says "seen" and never "propagated". A failed lookup is "unknown", never "missing": we only say missing when DNS says the name has no such data.
 */
export type Seen = 'found' | 'missing' | 'mismatch' | 'unknown';
export interface Resolver {
  resolve4(h: string): Promise<string[]>; resolve6(h: string): Promise<string[]>; resolveCname(h: string): Promise<string[]>;
  resolveMx(h: string): Promise<Array<{ exchange: string; priority: number }>>; resolveTxt(h: string): Promise<string[][]>;
  resolveSrv(h: string): Promise<Array<{ name: string; priority: number; weight: number; port: number }>>;
}
export const systemResolver: Resolver = {
  resolve4: (h) => dns.resolve4(h), resolve6: (h) => dns.resolve6(h), resolveCname: (h) => dns.resolveCname(h),
  resolveMx: (h) => dns.resolveMx(h), resolveTxt: (h) => dns.resolveTxt(h), resolveSrv: (h) => dns.resolveSrv(h),
};

export const fqdn = (name: string, domain: string) => (name === '@' ? domain : `${name}.${domain}`);
const NO_DATA = new Set(['ENODATA', 'ENOTFOUND', 'NXDOMAIN']);
const norm = (h: string) => h.toLowerCase().replace(/\.$/, '');
const cut = (s: string) => (s.length > 480 ? s.slice(0, 477) + '…' : s);
const txtValues = (rows: string[][]) => rows.map((r) => r.join(''));

export interface Outcome { state: Seen; seen: string | null }

/** Looks up one wanted record. Wildcards cannot be looked up by name, so they stay "unknown". */
export async function checkRecord(r: Pick<DnsRecord, 'type' | 'name' | 'value' | 'priority' | 'weight' | 'port'>, domain: string, res: Resolver = systemResolver): Promise<Outcome> {
  if (r.name.includes('*')) return { state: 'unknown', seen: null };
  const host = fqdn(r.name, domain);
  try {
    let values: string[], match: boolean;
    switch (r.type) {
      case 'A': values = await res.resolve4(host); match = values.includes(r.value); break;
      case 'AAAA': values = (await res.resolve6(host)).map((v) => v.toLowerCase()); match = values.includes(r.value.toLowerCase()); break;
      case 'CNAME': values = (await res.resolveCname(host)).map(norm); match = values.includes(norm(r.value)); break;
      case 'MX': { const mx = await res.resolveMx(host); values = mx.map((m) => `${m.priority} ${norm(m.exchange)}`); match = mx.some((m) => norm(m.exchange) === norm(r.value) && m.priority === r.priority); break; }
      case 'TXT': values = txtValues(await res.resolveTxt(host)); match = values.includes(r.value); break;
      case 'SRV': { const s = await res.resolveSrv(host); values = s.map((x) => `${x.priority} ${x.weight} ${x.port} ${norm(x.name)}`); match = s.some((x) => norm(x.name) === norm(r.value) && x.priority === r.priority && x.weight === r.weight && x.port === r.port); break; }
      default: return { state: 'unknown', seen: null };
    }
    return { state: match ? 'found' : values.length ? 'mismatch' : 'missing', seen: cut(values.join(' | ')) || null };
  } catch (e) {
    const code = (e as { code?: string }).code;
    return code && NO_DATA.has(code) ? { state: 'missing', seen: null } : { state: 'unknown', seen: null };
  }
}

/** Ownership proof: the TXT record `_runvax-verify.<domain>` must hold `runvax-verification=<token>`. */
export const VERIFY_NAME = '_runvax-verify';
export const verifyValue = (token: string) => `runvax-verification=${token}`;
export async function checkOwnership(domain: string, token: string, res: Resolver = systemResolver): Promise<Seen> {
  return (await checkRecord({ type: 'TXT', name: VERIFY_NAME, value: verifyValue(token) }, domain, res)).state;
}
