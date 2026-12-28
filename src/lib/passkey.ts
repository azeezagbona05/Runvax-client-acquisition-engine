/** Offering passkey (Face ID / fingerprint) sign-in after a login, and remembering it in this browser. Browser only. */

const OFFER = 'rvx_passkey_offer';
const EMAIL = 'rvx_passkey_email';
const on = (email: string) => `rvx_passkey_on:${email.toLowerCase()}`;
const never = (email: string) => `rvx_passkey_never:${email.toLowerCase()}`;

const read = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };
const write = (k: string, v: string | null) => {
  try { if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch { /* storage blocked: we just ask or prefill less */ }
};

/** Set by the sign-in and sign-up pages, so the offer follows a login (Google included, which leaves the site). */
export const askAfterLogin = () => write(OFFER, '1');
export const offerWaiting = () => read(OFFER) === '1';
export const offerAnswered = () => write(OFFER, null);

export const passkeyOnHere = (email: string) => read(on(email)) === '1';
export const neverAsk = (email: string) => write(never(email), '1');
export const askingStopped = (email: string) => read(never(email)) === '1';

/** This browser can sign this email in with a passkey: the sign-in page fills it in and shows the button. */
export function rememberPasskey(email: string): void {
  write(on(email), '1');
  write(EMAIL, email.toLowerCase());
}
export const rememberedPasskeyEmail = () => read(EMAIL);

/** True only where the device itself has Face ID, a fingerprint reader, Windows Hello or a screen lock. */
export async function deviceHasBiometrics(): Promise<boolean> {
  try { return !!window.PublicKeyCredential && await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable(); } catch { return false; }
}

/** Creates a passkey on this device for the signed-in person. Throws if they cancel or the server refuses. */
export async function enablePasskey(email: string): Promise<void> {
  const { startRegistration } = await import('@simplewebauthn/browser');
  const optRes = await fetch('/api/auth/webauthn/register?platform=1');
  if (!optRes.ok) throw new Error('Could not start. Please try again.');
  const options = await optRes.json();
  const ua = navigator.userAgent;
  const deviceName = /iPhone|iPad/.test(ua) ? 'iPhone' : /Android/.test(ua) ? 'Android' : 'This device';
  let response;
  try {
    response = await startRegistration({ optionsJSON: options });
  } catch (e) {
    if ((e as Error).name === 'InvalidStateError') { rememberPasskey(email); return; } // this device already has one
    throw e;
  }
  const res = await fetch('/api/auth/webauthn/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ response, deviceName }),
  });
  if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error ?? 'Could not turn it on. Please try again.');
  rememberPasskey(email);
}
