/**
 * (Retired: RUNVAX 2.0 is the default for everyone, so the cookie below no longer decides anything. The helpers stay so older browsers that still hold it keep working.)
 * Was: "Take me to RUNVAX 2.0 by default": remembered after someone switches once. It is a cookie, so the server can send a
 * signed-in person from the classic home page straight to the new experience, before the classic page is even drawn.
 * It is per browser. Going back to the classic app clears it.
 */
import { LANDING_HOME } from './home';

export const V2_COOKIE = 'rv2';
const YEAR = 365 * 24 * 60 * 60;

export function prefersV2(): boolean {
  try { return document.cookie.split('; ').some((c) => c === `${V2_COOKIE}=1`); } catch { return false; }
}

export function setPrefersV2(on: boolean): void {
  try {
    const secure = typeof location !== 'undefined' && location.protocol === 'https:' ? '; Secure' : '';
    document.cookie = `${V2_COOKIE}=${on ? '1' : ''}; path=/; max-age=${on ? YEAR : 0}; SameSite=Lax${secure}`;
  } catch { /* the choice is not remembered */ }
}

/** RUNVAX 2.0 is the product now: a signed-in person who opens a classic entry page (the home page or the classic finder) is sent straight to it. No choice or cookie is needed. */
export const CLASSIC_ENTRY_PATHS = ['/', '/find'];
export function homeRedirect(o: { pathname: string; signedIn: boolean }): string | null {
  return o.signedIn && CLASSIC_ENTRY_PATHS.includes(o.pathname) ? LANDING_HOME : null;
}

/**
 * Whether the classic-page invitation to RUNVAX 2.0 (top banner, popup, floating button) belongs on this page. The settings area
 * (API keys, domains, webhooks...) is used from RUNVAX 2.0 itself, so an invitation to "switch" there only covers the form.
 */
export const invitesToV2 = (pathname: string): boolean => !(pathname === '/settings' || pathname.startsWith('/settings/'));
