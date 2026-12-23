import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { homeRedirect, invitesToV2, prefersV2, setPrefersV2 } from '@/lib/v2Preference';
import { markSwitched } from '@/lib/celebrate';

/** A tiny cookie jar that behaves like document.cookie for the parts the code uses. */
function jar() {
  const store = new Map<string, string>();
  return {
    get cookie() { return Array.from(store).map(([k, v]) => `${k}=${v}`).join('; '); },
    set cookie(line: string) {
      const [pair, ...attrs] = line.split(';').map((x) => x.trim());
      const [k, v = ''] = pair.split('=');
      const age = attrs.find((a) => a.startsWith('max-age='));
      if (age && Number(age.split('=')[1]) <= 0) store.delete(k); else store.set(k, v);
      last = line;
    },
  };
}
let last = '';
beforeEach(() => { last = ''; vi.stubGlobal('document', jar()); vi.stubGlobal('location', { protocol: 'https:' }); vi.stubGlobal('sessionStorage', { getItem: () => null, setItem() {}, removeItem() {} }); vi.stubGlobal('localStorage', { getItem: () => null, setItem() {}, removeItem() {} }); vi.stubGlobal('window', {}); });
afterEach(() => { vi.unstubAllGlobals(); });

describe('remembering that someone chose RUNVAX 2.0', () => {
  it('starts off, turns on for a year, and turns off again', () => {
    expect(prefersV2()).toBe(false);
    setPrefersV2(true);
    expect(prefersV2()).toBe(true);
    expect(last).toMatch(/rv2=1; path=\/; max-age=31536000; SameSite=Lax; Secure/);
    setPrefersV2(false);
    expect(prefersV2()).toBe(false);
  });
  it('switching through the button is what turns it on', () => {
    expect(prefersV2()).toBe(false);
    markSwitched();
    expect(prefersV2()).toBe(true);
  });
  it('does not mark the cookie Secure on plain http (local development)', () => {
    vi.stubGlobal('location', { protocol: 'http:' });
    setPrefersV2(true);
    expect(last).not.toMatch(/Secure/);
  });
});

describe('where the classic entry pages send someone', () => {
  it('every signed-in person goes to RUNVAX 2.0 from the home page and the classic finder, with no choice needed', () => {
    expect(homeRedirect({ pathname: '/', signedIn: true })).toBe('/client-acquisition');
    expect(homeRedirect({ pathname: '/find', signedIn: true })).toBe('/client-acquisition');
  });
  it('nobody else is moved: not signed out, not on other pages', () => {
    expect(homeRedirect({ pathname: '/', signedIn: false })).toBeNull();
    expect(homeRedirect({ pathname: '/find', signedIn: false })).toBeNull();
    expect(homeRedirect({ pathname: '/pricing', signedIn: true })).toBeNull();
    expect(homeRedirect({ pathname: '/dashboard', signedIn: true })).toBeNull();
    expect(homeRedirect({ pathname: '/client-acquisition', signedIn: true })).toBeNull();
  });
});

describe('invitesToV2', () => {
  it('keeps the RUNVAX 2.0 invitation off the settings area', () => {
    for (const p of ['/settings', '/settings/api-keys', '/settings/domains', '/settings/webhooks']) expect(invitesToV2(p), p).toBe(false);
  });
  it('still invites on the classic pages, including look-alike paths', () => {
    for (const p of ['/', '/dashboard', '/campaigns', '/settingsx', '/account/settings', '/pricing']) expect(invitesToV2(p), p).toBe(true);
  });
});
