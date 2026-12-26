import { describe, it, expect } from 'vitest';
import { effectiveScopes, parseRequestedScopes, parseExpiry, availableScopes, SCOPES } from '@/lib/api/scopes';

describe('API scopes', () => {
  it('only the content scopes are grantable today; every other scope is listed as planned', () => {
    expect(availableScopes()).toEqual(['content:read', 'content:report']);
    expect(SCOPES.filter((s) => !s.available).length).toBeGreaterThanOrEqual(9);
  });
  it('legacy NULL means content:read, never everything; junk entries are dropped', () => {
    expect(effectiveScopes(null)).toEqual(['content:read']);
    expect(effectiveScopes(['content:read', 'leads:write', 'admin', 5])).toEqual(['content:read']);
    expect(effectiveScopes('content:read')).toEqual([]);
  });
  it('validates requested scopes', () => {
    expect(parseRequestedScopes(undefined)).toEqual({ ok: true, scopes: ['content:read'] });
    expect(parseRequestedScopes(['content:read', 'content:read'])).toEqual({ ok: true, scopes: ['content:read'] });
    expect(parseRequestedScopes([]).ok).toBe(false);
    expect(parseRequestedScopes(['leads:read']).ok).toBe(false);
    expect(parseRequestedScopes('content:read').ok).toBe(false);
  });
  it('validates expiry', () => {
    const now = Date.parse('2026-12-22T00:00:00Z');
    expect(parseExpiry(undefined, now)).toEqual({ ok: true, at: null });
    expect(parseExpiry('2026-12-01', now).ok).toBe(false);
    expect(parseExpiry('nope', now).ok).toBe(false);
    expect(parseExpiry('2030-01-01', now).ok).toBe(false);
    expect(parseExpiry('2027-03-01', now).ok).toBe(true);
  });
});
