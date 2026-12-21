import crypto from 'node:crypto';

/** A form hands out a signed load time. A submission must carry it, and a human cannot fill a form in under a couple of seconds. Stops simple scripts that post straight to the endpoint. */
export const MIN_FILL_MS = 2_000;
export const MAX_AGE_MS = 24 * 3_600_000;
const secret = () => process.env.NEXTAUTH_SECRET || process.env.AUTH_SECRET || '';
const mac = (key: string, ts: number) => crypto.createHmac('sha256', secret()).update(`form:${key}:${ts}`).digest('base64url').slice(0, 32);

export const loadToken = (key: string, now = Date.now()) => (secret() ? `${now}.${mac(key, now)}` : '');

/** True when the token is genuine, old enough and not stale. With no server secret configured the check is skipped rather than blocking every form. */
export function tokenOk(key: string, token: unknown, now = Date.now()): boolean {
  if (!secret()) return true;
  if (typeof token !== 'string') return false;
  const [t, m] = token.split('.'); const ts = Number(t);
  if (!m || !Number.isFinite(ts)) return false;
  const want = Buffer.from(mac(key, ts)), got = Buffer.from(m);
  if (want.length !== got.length || !crypto.timingSafeEqual(want, got)) return false;
  return now - ts >= MIN_FILL_MS && now - ts <= MAX_AGE_MS;
}
