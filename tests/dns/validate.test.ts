import { describe, it, expect } from 'vitest';
import { validateRecord, relativeName, checkAgainstZone, auditZone, deletionRisk, checkSpf, checkDmarc, checkDkim, chunkTxt, type DnsRecord } from '@/lib/dns/validate';

const Z = 'example.com';
const ok = (r: Parameters<typeof validateRecord>[0]) => { const v = validateRecord(r, Z); if (!v.ok) throw new Error(v.errors.join('; ')); return v; };
const bad = (r: Parameters<typeof validateRecord>[0]) => { const v = validateRecord(r, Z); expect(v.ok).toBe(false); return v.ok ? [] : v.errors; };
const rec = (type: DnsRecord['type'], name: string, value: string, extra: Partial<DnsRecord> = {}): DnsRecord => ({ type, name, value, ttl: 3600, ...extra });

describe('names', () => {
  it('normalises apex and full names', () => {
    expect(relativeName('@', Z)).toBe('@'); expect(relativeName('', Z)).toBe('@'); expect(relativeName('example.com', Z)).toBe('@');
    expect(relativeName('WWW', Z)).toBe('www'); expect(relativeName('www.example.com', Z)).toBe('www'); expect(relativeName('www.example.com.', Z)).toBe('www');
    expect(relativeName('_dmarc', Z)).toBe('_dmarc'); expect(relativeName('*.shop', Z)).toBe('*.shop');
  });
  it('rejects names outside the zone or malformed', () => {
    expect(relativeName('www.other.com.', Z)).toBeNull(); expect(relativeName('-bad', Z)).toBeNull(); expect(relativeName('a b', Z)).toBeNull();
    expect(relativeName('x'.repeat(64), Z)).toBeNull(); expect(relativeName('a..b', Z)).toBeNull();
  });
});

describe('A / AAAA', () => {
  it('accepts valid addresses and warns on private ones', () => {
    expect(ok({ type: 'a', name: '@', value: '203.0.113.10' }).record.ttl).toBe(3600);
    expect(ok({ type: 'A', name: 'www', value: '10.0.0.4' }).warnings.length).toBe(1);
    expect(ok({ type: 'AAAA', name: '@', value: '2001:db8::1' }).ok).toBe(true);
  });
  it('rejects wrong families and junk', () => {
    bad({ type: 'A', name: '@', value: '2001:db8::1' }); bad({ type: 'A', name: '@', value: '999.1.1.1' }); bad({ type: 'AAAA', name: '@', value: '1.2.3.4' }); bad({ type: 'A', name: '@', value: 'example.net' });
  });
});

describe('CNAME / MX / SRV', () => {
  it('CNAME needs a host target and cannot be on the apex', () => {
    expect(ok({ type: 'CNAME', name: 'www', value: 'Target.Example.NET.' }).record.value).toBe('target.example.net');
    expect(bad({ type: 'CNAME', name: '@', value: 'x.example.net' }).join()).toMatch(/bare domain/);
    bad({ type: 'CNAME', name: 'www', value: '203.0.113.1' }); bad({ type: 'CNAME', name: 'www', value: 'localhost' });
  });
  it('MX needs priority and a host', () => {
    expect(ok({ type: 'MX', name: '@', value: 'smtp.google.com', priority: 1 }).record.priority).toBe(1);
    bad({ type: 'MX', name: '@', value: 'smtp.google.com' }); bad({ type: 'MX', name: '@', value: 'smtp.google.com', priority: -1 }); bad({ type: 'MX', name: '@', value: '1.2.3.4', priority: 10 });
  });
  it('SRV validates name, numbers and target', () => {
    ok({ type: 'SRV', name: '_sip._tcp', value: 'sip.example.net', priority: 10, weight: 5, port: 5060 });
    ok({ type: 'SRV', name: '_sip._tcp', value: '.', priority: 0, weight: 0, port: 1 });
    bad({ type: 'SRV', name: 'sip', value: 'sip.example.net', priority: 10, weight: 5, port: 5060 });
    bad({ type: 'SRV', name: '_sip._tcp', value: 'sip.example.net', priority: 10, weight: 5, port: 0 });
    bad({ type: 'SRV', name: '_sip._tcp', value: 'sip.example.net', priority: 10, weight: 5 });
  });
});

describe('TTL and type', () => {
  it('bounds TTL and rejects unknown types', () => {
    bad({ type: 'A', name: '@', value: '203.0.113.1', ttl: 5 }); bad({ type: 'A', name: '@', value: '203.0.113.1', ttl: 999999 }); bad({ type: 'A', name: '@', value: '203.0.113.1', ttl: 60.5 });
    expect(bad({ type: 'NS', name: '@', value: 'ns1.example.net' })[0]).toMatch(/must be one of/);
  });
});

describe('TXT, SPF, DMARC, DKIM', () => {
  it('SPF rules', () => {
    expect(checkSpf('v=spf1 include:_spf.google.com ~all').errors).toEqual([]);
    expect(checkSpf('include:x.com ~all').errors[0]).toMatch(/start/);
    expect(checkSpf('v=spf1 include:_spf.google.com').errors.join()).toMatch(/end with/);
    expect(checkSpf('v=spf1 +all').warnings.length).toBe(1);
    expect(checkSpf('v=spf1 ip4:999.1.1.1 ~all').errors.length).toBe(1);
    const many = 'v=spf1 ' + Array.from({ length: 11 }, (_, i) => `include:s${i}.example.net`).join(' ') + ' ~all';
    expect(checkSpf(many).errors.join()).toMatch(/limit is 10/);
  });
  it('DMARC rules', () => {
    expect(checkDmarc('v=DMARC1; p=reject; rua=mailto:d@example.com').errors).toEqual([]);
    expect(checkDmarc('v=DMARC1; p=none').warnings.length).toBe(1);
    expect(checkDmarc('v=DMARC1').errors[0]).toMatch(/policy/);
    expect(checkDmarc('v=DMARC1; p=maybe').errors.length).toBe(1);
    expect(checkDmarc('v=DMARC1; p=none; pct=200').errors.length).toBe(1);
    expect(checkDmarc('v=DMARC1; p=none; rua=d@example.com').errors.length).toBe(1);
  });
  it('DKIM needs a plausible key', () => {
    expect(checkDkim('v=DKIM1; k=rsa; p=' + 'A'.repeat(100)).errors).toEqual([]);
    expect(checkDkim('v=DKIM1; k=rsa').errors.length).toBe(1);
    expect(checkDkim('v=DKIM1; p=short').errors.length).toBe(1);
  });
  it('TXT value handling', () => {
    expect(ok({ type: 'TXT', name: '@', value: '"hello world"' }).record.value).toBe('hello world');
    bad({ type: 'TXT', name: '@', value: '' }); bad({ type: 'TXT', name: '@', value: 'x'.repeat(2049) }); bad({ type: 'TXT', name: '@', value: 'a\u0000b' });
    expect(bad({ type: 'TXT', name: 'www', value: 'v=DMARC1; p=none' })[0]).toMatch(/_dmarc/);
    expect(bad({ type: 'TXT', name: '_dmarc', value: 'hello' })[0]).toMatch(/DMARC/);
    expect(ok({ type: 'TXT', name: 'www', value: 'v=spf1 ~all' }).warnings.join()).toMatch(/bare domain/);
    bad({ type: 'TXT', name: 's1._domainkey', value: 'v=DKIM1; k=rsa' });
    expect(chunkTxt('x'.repeat(600)).map((c) => c.length)).toEqual([255, 255, 90]);
  });
});

describe('zone-level rules', () => {
  const zone = [rec('A', '@', '203.0.113.1'), rec('CNAME', 'www', 'example.net'), rec('TXT', '@', 'v=spf1 ~all'), rec('TXT', '_dmarc', 'v=DMARC1; p=none')];
  it('blocks CNAME conflicts both ways, duplicates, second SPF and second DMARC', () => {
    expect(checkAgainstZone(rec('CNAME', 'blog', 'x.example.net'), zone)).toEqual([]);
    expect(checkAgainstZone(rec('CNAME', '@', 'x.example.net'), zone).length).toBe(1);
    expect(checkAgainstZone(rec('A', 'www', '203.0.113.2'), zone)[0]).toMatch(/CNAME/);
    expect(checkAgainstZone(rec('A', '@', '203.0.113.1'), zone)[0]).toMatch(/already exists/);
    expect(checkAgainstZone(rec('TXT', '@', 'v=spf1 include:a.com ~all'), zone)[0]).toMatch(/only one/);
    expect(checkAgainstZone(rec('TXT', '_dmarc', 'v=DMARC1; p=reject'), zone)[0]).toMatch(/only one/);
    expect(checkAgainstZone(rec('TXT', '@', 'google-site-verification=abc'), zone)).toEqual([]);
  });
  it('audits a whole zone', () => {
    expect(auditZone(zone)).toEqual([]);
    expect(auditZone([rec('A', 'www', '1.1.1.1'), rec('CNAME', 'www', 'x.example.net'), rec('TXT', '@', 'v=spf1 ~all'), rec('TXT', '@', 'v=spf1 -all')]).length).toBe(2);
  });
});

describe('deletion protection', () => {
  const crit = (r: DnsRecord) => deletionRisk(r).critical;
  it('flags records that keep a site up and mail trusted', () => {
    expect(crit(rec('MX', '@', 'smtp.google.com', { priority: 1 }))).toBe(true);
    expect(crit(rec('TXT', '@', 'v=spf1 ~all'))).toBe(true);
    expect(crit(rec('TXT', '_dmarc', 'v=DMARC1; p=none'))).toBe(true);
    expect(crit(rec('CNAME', 's1._domainkey', 'x.example.net'))).toBe(true);
    expect(crit(rec('TXT', '@', 'google-site-verification=abc'))).toBe(true);
    expect(crit(rec('TXT', '@', 'MS=ms12345678'))).toBe(true);
    expect(crit(rec('A', '@', '203.0.113.1'))).toBe(true);
    expect(crit(rec('CNAME', 'www', 'example.net'))).toBe(true);
    expect(deletionRisk(rec('MX', '@', 'x.example.net', { priority: 1 })).reason).toBeTruthy();
  });
  it('lets ordinary records go', () => {
    expect(crit(rec('A', 'staging', '203.0.113.9'))).toBe(false);
    expect(crit(rec('TXT', 'note', 'hello'))).toBe(false);
  });
});
