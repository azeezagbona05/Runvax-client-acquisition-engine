import crypto from 'node:crypto';
import { NextRequest } from 'next/server';
import { prisma } from '@/lib/prisma';
import { allScopes } from '@/lib/mcp/scopes';
import { POST as mcpPost } from '@/app/api/mcp/route';
import { POST as tokenPost } from '@/app/api/oauth/token/route';
import { POST as registerPost } from '@/app/api/oauth/register/route';
import { POST as decide } from '@/app/api/oauth/authorize/route';

/** Drives the real route handlers the way an AI app does. The signed-in person is `who.id`, set by the test's requireUser mock. */
export const APP = 'https://runvax.test', MCP = `${APP}/api/mcp`, CALLBACK = 'https://claude.ai/api/mcp/auth_callback';
export const run = crypto.randomBytes(4).toString('hex');
export const pkce = () => { const verifier = crypto.randomBytes(32).toString('base64url'); return { verifier, challenge: crypto.createHash('sha256').update(verifier).digest('base64url') }; };
const json = (url: string, body: unknown, headers: Record<string, string> = {}) => new NextRequest(url, { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json', ...headers } });

/** Each test file calls from its own address: registrations are limited per address, and in CI all files share one database. */
const IP = `10.${Array.from(crypto.randomBytes(3)).join('.')}`;
export const register = (body: object = {}) => registerPost(json(`${APP}/api/oauth/register`, { client_name: 'Claude', redirect_uris: [CALLBACK], ...body }, { 'x-forwarded-for': IP }));
export const consent = (body: object, origin = APP) => decide(json(`${APP}/api/oauth/authorize`, body, { origin }));
export const token = (f: Record<string, string>) => tokenPost(new NextRequest(`${APP}/api/oauth/token`, { method: 'POST', body: new URLSearchParams(f).toString(), headers: { 'content-type': 'application/x-www-form-urlencoded' } }));
export const post = (body: unknown, access?: string, headers: Record<string, string> = {}) => mcpPost(json(MCP, body, { ...(access ? { authorization: `Bearer ${access}` } : {}), ...headers }));

export async function connect(orgIds: string[], scopes = allScopes()) {
  const app = await (await register()).json(), client_id = app.client_id as string, k = pkce(); if (!client_id) throw new Error(`not registered: ${JSON.stringify(app)}`);
  const params = { response_type: 'code', client_id, redirect_uri: CALLBACK, code_challenge: k.challenge, code_challenge_method: 'S256', state: 's1', resource: MCP };
  const d = await (await consent({ params, approve: true, orgIds, scopes })).json();
  if (!d.redirect) return { error: d.error as string } as never;
  const code = new URL(d.redirect).searchParams.get('code')!;
  const form = { grant_type: 'authorization_code', client_id, code, redirect_uri: CALLBACK, code_verifier: k.verifier, resource: MCP };
  const t = await (await token(form)).json(); if (!t.access_token) throw new Error(`no token: ${JSON.stringify(t)}`);
  const id = (await prisma.mcpConnection.findFirstOrThrow({ where: { clientId: client_id } })).id;
  return { id, client_id, params, form, redirect: d.redirect as string, access: t.access_token as string, refresh: t.refresh_token as string, granted: t };
}
/* eslint-disable @typescript-eslint/no-explicit-any */
export async function call(access: string, name: string, args: object = {}): Promise<any> {
  const res = await post({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, access), b = await res.json();
  return { http: res.status, headers: res.headers, error: b.error, failed: !!b.result?.isError, text: b.result?.content?.[0]?.text as string, category: b.result?._meta?.['runvax/error'], data: b.result?.structuredContent };
}
/** A person with one organization and a role in it. */
export async function person(name: string, orgId?: string, role = 'owner') {
  const u = await prisma.user.create({ data: { email: `${name}-${run}@x.test`, name, emailVerified: new Date() } });
  const org = orgId ?? (await prisma.organization.create({ data: { name: `${name} Ltd`, slug: `${name}-${run}`, kind: 'business', createdById: u.id } })).id;
  await prisma.membership.create({ data: { orgId: org, userId: u.id, role } });
  return { id: u.id, org };
}
