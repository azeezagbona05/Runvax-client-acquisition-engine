import { issuer } from '../config';
import { allScopes, cleanScopes } from '../scopes';
import { ClientError, findClient, knownApp, redirectAllowed, redirectHost } from './clients';
import { resourceOk } from './http';

/** The request an AI app sends a person with. Checked when the consent screen opens and again when they agree. */
export const PARAMS = ['response_type', 'client_id', 'redirect_uri', 'scope', 'state', 'code_challenge', 'code_challenge_method', 'resource'] as const;
export type AuthParams = Partial<Record<(typeof PARAMS)[number], string>>;
export const readParams = (get: (k: string) => unknown): AuthParams => Object.fromEntries(PARAMS.flatMap((k) => { const v = get(k); return typeof v === 'string' && v.length <= 2000 ? [[k, v]] : []; }));

export interface AuthRequest { clientId: string; name: string; /** The product that owns the return address; null when the name is only the app's own claim. */ known: string | null; host: string; redirectUri: string; state?: string; codeChallenge: string; scopes: string[] }
export type Checked = { ok: true; request: AuthRequest } | /** Safe to send back to the app. `auto`: the address belongs to a product we recognise, so no click is needed. */ { ok: false; back: string; auto: boolean } | /** Never sent anywhere: the return address itself is not trusted. */ { ok: false; message: string };

export function backTo(redirectUri: string, p: Record<string, string | undefined>): string {
  const u = new URL(redirectUri);
  for (const [k, v] of Object.entries({ ...p, iss: issuer() })) if (v !== undefined) u.searchParams.set(k, v);
  return u.toString();
}

export async function checkRequest(p: AuthParams): Promise<Checked> {
  let client; try { client = await findClient(p.client_id); } catch (e) { if (e instanceof ClientError) return { ok: false, message: e.message }; throw e; }
  if (!p.redirect_uri || !redirectAllowed(client.redirectUris, p.redirect_uri)) return { ok: false, message: 'The app asked to send you to an address it did not register. Nothing was shared.' };
  const uri = p.redirect_uri, back = (error: string, error_description: string): Checked => ({ ok: false, auto: !!knownApp(uri), back: backTo(uri, { error, error_description, state: p.state }) });
  if (p.response_type !== 'code') return back('unsupported_response_type', 'Use response_type=code');
  if (p.code_challenge_method !== 'S256' || !/^[A-Za-z0-9_-]{43}$/.test(p.code_challenge ?? '')) return back('invalid_request', 'PKCE with S256 is required');
  if (!resourceOk(p.resource)) return back('invalid_target', 'Unknown resource');
  const asked = cleanScopes(p.scope ?? '');
  if (p.scope && !asked.length) return back('invalid_scope', 'None of the requested permissions exist');
  return { ok: true, request: { clientId: client.clientId, name: client.name, known: knownApp(uri), host: redirectHost(uri), redirectUri: uri, state: p.state, codeChallenge: p.code_challenge!, scopes: asked.length ? asked : allScopes() } };
}
