import { describe, it, expect, afterEach } from 'vitest';
import { loadToken, tokenOk, MIN_FILL_MS, MAX_AGE_MS } from '@/lib/studio/forms/guard';

const KEY = 'rvf_abcdefghijklmnopqrstuvwx';
const old = process.env.NEXTAUTH_SECRET;
afterEach(() => { process.env.NEXTAUTH_SECRET = old; });

describe('form load token', () => {
  it('is refused when sent too fast, too late, forged, for another form, or missing', () => {
    process.env.NEXTAUTH_SECRET = 'test-secret';
    const t0 = 1_000_000; const t = loadToken(KEY, t0);
    expect(tokenOk(KEY, t, t0 + 100)).toBe(false);
    expect(tokenOk(KEY, t, t0 + MIN_FILL_MS)).toBe(true);
    expect(tokenOk(KEY, t, t0 + MAX_AGE_MS + 1)).toBe(false);
    expect(tokenOk('rvf_zzzzzzzzzzzzzzzzzzzzzzzz', t, t0 + MIN_FILL_MS)).toBe(false);
    expect(tokenOk(KEY, `${t0}.forged`, t0 + MIN_FILL_MS)).toBe(false);
    expect(tokenOk(KEY, undefined, t0 + MIN_FILL_MS)).toBe(false);
  });
  it('is skipped (not blocking every form) when the server has no secret', () => {
    delete process.env.NEXTAUTH_SECRET; delete process.env.AUTH_SECRET;
    expect(loadToken(KEY)).toBe('');
    expect(tokenOk(KEY, undefined)).toBe(true);
  });
});
