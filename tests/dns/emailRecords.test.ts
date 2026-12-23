import { describe, it, expect } from 'vitest';
import { generateEmailRecords, mergeSpf, assessEmailAuth } from '@/lib/dns/emailRecords';
import type { DnsRecord } from '@/lib/dns/validate';

const gen = (s: Parameters<typeof generateEmailRecords>[0]) => { const r = generateEmailRecords(s); if (!r.ok) throw new Error(r.errors.join('; ')); return r; };
const find = (r: ReturnType<typeof gen>, id: string) => r.items.find((i) => i.id === id)!;
const K = 'v=DKIM1; k=rsa; p=' + 'MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEA'.repeat(4);

describe('Google Workspace', () => {
  const r = gen({ domain: 'Example.com', mailbox: 'google', dmarc: { policy: 'none', rua: 'dmarc@example.com' }, dkim: [{ selector: 'google', type: 'TXT', value: K }] });
  it('routes mail, authorises Google to send, and adds DMARC', () => {
    expect(find(r, 'mx-google').record).toMatchObject({ type: 'MX', name: '@', value: 'smtp.google.com', priority: 1 });
    expect(find(r, 'spf').record?.value).toBe('v=spf1 include:_spf.google.com ~all');
    expect(find(r, 'dmarc').record?.value).toBe('v=DMARC1; p=none; rua=mailto:dmarc@example.com');
    expect(find(r, 'dkim-google').record?.name).toBe('google._domainkey');
  });
  it('never invents the ownership token', () => {
    const v = find(r, 'verify-google'); expect(v.record).toBeNull(); expect(v.needs).toMatch(/google-site-verification/);
  });
  it('uses the token once it is supplied', () => {
    const t = 'google-site-verification=' + 'a'.repeat(43);
    expect(find(gen({ domain: 'example.com', mailbox: 'google', verification: { google: t } }), 'verify-google').record?.value).toBe(t);
  });
  it('says a mailbox plan is required', () => { expect(find(r, 'mx-google').note).toMatch(/does not create one/); });
});

describe('Microsoft 365', () => {
  it('builds the tenant-style MX host, SPF include and needs the MS= token', () => {
    const r = gen({ domain: 'my-shop.co.uk', mailbox: 'microsoft' });
    expect(find(r, 'mx-microsoft').record).toMatchObject({ value: 'my-shop-co-uk.mail.protection.outlook.com', priority: 0 });
    expect(find(r, 'spf').record?.value).toBe('v=spf1 include:spf.protection.outlook.com ~all');
    expect(find(r, 'verify-microsoft').needs).toMatch(/MS=ms/);
  });
  it('rejects a malformed token', () => {
    const r = generateEmailRecords({ domain: 'example.com', mailbox: 'microsoft', verification: { microsoft: 'ms=1' } });
    expect(r.ok).toBe(false);
  });
});

describe('sending-only and custom providers', () => {
  it('no mailbox: no MX, SPF from the named sender, DKIM waits for provider value', () => {
    const r = gen({ domain: 'example.com', senders: [{ include: 'include:Mail.Sender.net' }], dkim: [{ selector: 'k1', type: 'CNAME' }], spfPolicy: '-all' });
    expect(r.items.some((i) => i.purpose === 'mx')).toBe(false);
    expect(find(r, 'spf').record?.value).toBe('v=spf1 include:mail.sender.net -all');
    expect(find(r, 'dkim-k1')).toMatchObject({ record: null }); expect(find(r, 'dkim-k1').needs).toMatch(/CNAME target/);
  });
  it('rejects bad includes, bad selectors, bad DMARC', () => {
    expect(generateEmailRecords({ domain: 'example.com', senders: [{ include: 'not a domain' }] }).ok).toBe(false);
    expect(generateEmailRecords({ domain: 'example.com', dkim: [{ selector: 'bad selector', type: 'TXT', value: K }] }).ok).toBe(false);
    expect(generateEmailRecords({ domain: 'example.com', dmarc: { rua: 'nope' } }).ok).toBe(false);
    expect(generateEmailRecords({ domain: 'example.com', dmarc: { pct: 500 } }).ok).toBe(false);
    expect(generateEmailRecords({ domain: 'localhost' }).ok).toBe(false);
  });
  it('rejects a DKIM value that is not a key', () => {
    expect(generateEmailRecords({ domain: 'example.com', dkim: [{ selector: 'k1', type: 'TXT', value: 'v=DKIM1; k=rsa' }] }).ok).toBe(false);
  });
  it('warns when DKIM or DMARC are missing and when SPF lookups run high', () => {
    const w = gen({ domain: 'example.com', mailbox: 'google' }).warnings.join(' ');
    expect(w).toMatch(/No DKIM/); expect(w).toMatch(/No DMARC/);
    const many = gen({ domain: 'example.com', senders: Array.from({ length: 8 }, (_, i) => ({ include: `s${i}.example.net` })) });
    expect(many.warnings.join()).toMatch(/lookups/);
    expect(generateEmailRecords({ domain: 'example.com', senders: Array.from({ length: 11 }, (_, i) => ({ include: `s${i}.example.net` })) }).ok).toBe(false);
  });
  it('every generated record is valid for the domain', () => {
    const r = gen({ domain: 'example.com', mailbox: 'microsoft', senders: ['google'], dmarc: { policy: 'quarantine', pct: 50, subdomainPolicy: 'reject' } });
    expect(r.items.filter((i) => i.record).every((i) => i.record!.ttl === 3600)).toBe(true);
    expect(find(r, 'dmarc').note).toMatch(/Enforcing/);
  });
});

describe('mergeSpf', () => {
  it('adds to an existing record without losing senders or the policy', () => {
    expect(mergeSpf('v=spf1 ip4:203.0.113.5 include:old.example.net -all', ['include:_spf.google.com'])).toBe('v=spf1 ip4:203.0.113.5 include:old.example.net include:_spf.google.com -all');
  });
  it('does not duplicate and defaults the policy', () => {
    expect(mergeSpf('v=spf1 include:_spf.google.com ~all', ['include:_spf.google.com'])).toBe('v=spf1 include:_spf.google.com ~all');
    expect(mergeSpf(null, ['include:a.com'], '-all')).toBe('v=spf1 include:a.com -all');
  });
});

describe('assessEmailAuth', () => {
  const r = (type: DnsRecord['type'], name: string, value: string, extra: Partial<DnsRecord> = {}): DnsRecord => ({ type, name, value, ttl: 3600, ...extra });
  it('reports a healthy zone', () => {
    const c = assessEmailAuth([r('MX', '@', 'smtp.google.com', { priority: 1 }), r('TXT', '@', 'v=spf1 include:_spf.google.com ~all'), r('TXT', 'google._domainkey', K), r('TXT', '_dmarc', 'v=DMARC1; p=reject')]);
    expect(c.map((x) => x.state)).toEqual(['ok', 'ok', 'ok', 'ok']);
  });
  it('reports missing and broken pieces', () => {
    const c = Object.fromEntries(assessEmailAuth([r('TXT', '@', 'v=spf1 ~all'), r('TXT', '@', 'v=spf1 -all'), r('TXT', '_dmarc', 'v=DMARC1; p=none')]).map((x) => [x.id, x]));
    expect(c.mx.state).toBe('missing'); expect(c.spf.state).toBe('problem'); expect(c.dkim.state).toBe('missing'); expect(c.dmarc.state).toBe('ok');
    expect(c.dmarc.message).toMatch(/monitors/);
  });
});
