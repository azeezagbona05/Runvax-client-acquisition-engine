import { describe, it, expect, vi } from 'vitest';
import { ClearGrid, forgetUnveil, hasSeenUnveil, isWeakDevice, markUnveilSeen, particleCount, isNewAccount } from '@/lib/unveil/core';

describe('unveil: how much has been wiped', () => {
  it('a stroke clears the cells near it and they stay cleared', () => {
    const g = new ClearGrid(280, 280);
    expect(g.fraction).toBe(0);
    g.clear(14, 14, 266, 14, 20);
    expect(g.isClear(140, 14)).toBe(true);
    expect(g.isClear(140, 200)).toBe(false);
    expect(g.fraction).toBeCloseTo(0.1);
    g.clear(14, 14, 266, 14, 20);
    expect(g.fraction).toBeCloseTo(0.1);
  });
  it('wiping everything reaches 1, and points off screen are not "clear"', () => {
    const g = new ClearGrid(200, 100);
    g.clear(100, 50, 100, 50, 500);
    expect(g.fraction).toBe(1);
    expect(g.isClear(-5, 10)).toBe(false);
  });
});

describe('unveil: device budget', () => {
  it('phones and modest machines get fewer particles, within limits', () => {
    expect(particleCount(3840, 2160)).toBe(3800);
    expect(particleCount(390, 844, 6, true)).toBeLessThan(particleCount(1440, 900));
    expect(particleCount(1440, 900, 4)).toBeLessThan(particleCount(1440, 900, 8));
  });
  it('data saver and very small machines get the still version', () => {
    expect(isWeakDevice({ connection: { saveData: true } })).toBe(true);
    expect(isWeakDevice({ deviceMemory: 2 })).toBe(true);
    expect(isWeakDevice({ hardwareConcurrency: 8 })).toBe(false);
    expect(isWeakDevice({})).toBe(false);
  });
});

describe('unveil: every login is welcomed', () => {
  it('a visit to sign-in forgets who has seen it, and nothing else', () => {
    const store: Record<string, string> = {};
    const api = { getItem: (k: string) => store[k] ?? null, setItem: (k: string, v: string) => { Object.defineProperty(store, k, { value: v, enumerable: true, configurable: true, writable: true }); }, removeItem: (k: string) => { delete store[k]; } };
    vi.stubGlobal('localStorage', new Proxy(store, { get: (t, k) => (k in api ? api[k as keyof typeof api] : t[k as string]) }));
    markUnveilSeen('u1');
    api.setItem('aip_theme', 'light');
    expect(hasSeenUnveil('u1')).toBe(true);
    forgetUnveil();
    expect(hasSeenUnveil('u1')).toBe(false);
    expect(Object.keys(store)).toEqual(['aip_theme']);
    vi.unstubAllGlobals();
  });
});

describe('unveil: who is new', () => {
  it('only an account less than a day old is welcomed as new', () => {
    const now = Date.parse('2026-12-28T12:00:00Z');
    expect(isNewAccount(new Date('2026-12-28T09:00:00Z'), now)).toBe(true);
    expect(isNewAccount(new Date('2026-12-27T11:00:00Z'), now)).toBe(false);
  });
});
