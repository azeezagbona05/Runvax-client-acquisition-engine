import { describe, it, expect } from 'vitest';
import { checkRecord, checkOwnership, verifyValue, type Resolver } from '@/lib/dns/lookup';

const err = (code: string) => Object.assign(new Error(code), { code });
const res = (o: Partial<Resolver>): Resolver => ({
  resolve4: async () => { throw err('ENODATA'); }, resolve6: async () => { throw err('ENODATA'); }, resolveCname: async () => { throw err('ENODATA'); },
  resolveMx: async () => { throw err('ENODATA'); }, resolveTxt: async () => { throw err('ENODATA'); }, resolveSrv: async () => { throw err('ENODATA'); }, ...o });

describe('checkRecord', () => {
  it('found / mismatch / missing for A', async () => {
    const r = { type: 'A' as const, name: 'www', value: '203.0.113.1' };
    expect((await checkRecord(r, 'example.com', res({ resolve4: async (h) => (h === 'www.example.com' ? ['203.0.113.1'] : []) }))).state).toBe('found');
    expect((await checkRecord(r, 'example.com', res({ resolve4: async () => ['198.51.100.2'] }))).state).toBe('mismatch');
    expect((await checkRecord(r, 'example.com', res({}))).state).toBe('missing');
  });
  it('a failing resolver is "unknown", never "missing"', async () => {
    expect((await checkRecord({ type: 'A', name: '@', value: '1.1.1.1' }, 'example.com', res({ resolve4: async () => { throw err('ETIMEOUT'); } }))).state).toBe('unknown');
  });
  it('queries the apex by the bare name and wildcards stay unknown', async () => {
    let asked = ''; await checkRecord({ type: 'A', name: '@', value: '1.1.1.1' }, 'example.com', res({ resolve4: async (h) => { asked = h; return ['1.1.1.1']; } }));
    expect(asked).toBe('example.com');
    expect((await checkRecord({ type: 'A', name: '*.shop', value: '1.1.1.1' }, 'example.com', res({}))).state).toBe('unknown');
  });
  it('MX compares host and priority; TXT joins split strings; CNAME ignores case and dot', async () => {
    expect((await checkRecord({ type: 'MX', name: '@', value: 'smtp.google.com', priority: 1 }, 'example.com', res({ resolveMx: async () => [{ exchange: 'SMTP.google.com.', priority: 1 }] }))).state).toBe('found');
    expect((await checkRecord({ type: 'MX', name: '@', value: 'smtp.google.com', priority: 5 }, 'example.com', res({ resolveMx: async () => [{ exchange: 'smtp.google.com', priority: 1 }] }))).state).toBe('mismatch');
    expect((await checkRecord({ type: 'TXT', name: '@', value: 'abcdef' }, 'example.com', res({ resolveTxt: async () => [['abc', 'def']] }))).state).toBe('found');
    expect((await checkRecord({ type: 'CNAME', name: 'www', value: 'Target.example.net' }, 'example.com', res({ resolveCname: async () => ['target.example.net.'] }))).state).toBe('found');
  });
  it('ownership looks at _runvax-verify with the token', async () => {
    let asked = '';
    const r = res({ resolveTxt: async (h) => { asked = h; return [[verifyValue('tok')]]; } });
    expect(await checkOwnership('example.com', 'tok', r)).toBe('found'); expect(asked).toBe('_runvax-verify.example.com');
    expect(await checkOwnership('example.com', 'other', r)).toBe('mismatch');
  });
});
