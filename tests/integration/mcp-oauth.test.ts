/** Signing an AI app in, on a real disposable MySQL: registration, consent, codes, tokens, renewal, revocation, and both protocol generations. */
import { beforeAll, describe, expect, it, vi } from 'vitest';
const { who } = vi.hoisted(() => ({ who: { id: '' } }));
const guard = vi.hoisted(() => async () => (who.id ? { ok: true, userId: who.id } : { ok: false, response: new Response('{}', { status: 401 }) }));
vi.mock('@/lib/requireUser', () => ({ requireVerifiedUser: guard, requireUser: guard }));
import { NextRequest } from 'next/server';
import { prisma } from '@/lib/prisma';
import { allScopes } from '@/lib/mcp/scopes';
import { checkRequest } from '@/lib/mcp/oauth/request';
import { GET as asMeta } from '@/app/.well-known/oauth-authorization-server/route';
import { GET as prMeta } from '@/app/.well-known/oauth-protected-resource/[[...path]]/route';
import { GET as health } from '@/app/api/mcp/health/route';
import { GET as mcpGet } from '@/app/api/mcp/route';
import { POST as revokePost } from '@/app/api/oauth/revoke/route';
import { GET as settings } from '@/app/api/client-acquisition/mcp-connections/route';
import { DELETE as disconnect } from '@/app/api/client-acquisition/mcp-connections/[id]/route';
import { APP, call, CALLBACK, connect, consent, MCP, person, pkce, post, register, token } from '../helpers/mcp';

let a: { id: string; org: string }, b: { id: string; org: string };
beforeAll(async () => { process.env.MCP_CONNECTIONS = '1'; process.env.NEXTAUTH_URL = APP; a = await person('oa'); b = await person('ob'); who.id = a.id; });
const list = (access?: string) => post({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, access);

describe('finding out how to sign in', () => {
  it('a 401 points at metadata that leads all the way to the endpoints', async () => {
    const r = await list(); expect(r.status).toBe(401);
    expect(r.headers.get('www-authenticate')).toContain(`resource_metadata="${APP}/.well-known/oauth-protected-resource/api/mcp"`);
    const pr = await prMeta(new Request(APP), { params: { path: ['api', 'mcp'] } }).json(); expect(pr.resource).toBe(MCP); expect(pr.authorization_servers).toEqual([APP]);
    const as = await asMeta().json(); expect(as.issuer).toBe(APP); expect(as.code_challenge_methods_supported).toEqual(['S256']); expect(as.token_endpoint_auth_methods_supported).toEqual(['none']); expect(as.client_id_metadata_document_supported).toBe(true);
    expect(prMeta(new Request(APP), { params: { path: ['other'] } }).status).toBe(404);
  });
  it('everything is absent while the switch is off, and the old address still answers', async () => {
    process.env.MCP_CONNECTIONS = '';
    try { expect(asMeta().status).toBe(404); expect((await register()).status).toBe(404); expect((await token({ client_id: 'x' })).status).toBe(404); expect((await consent({})).status).toBe(404); const r = await list('rvx_mcp_at_x'); expect(r.status).toBe(401); expect(r.headers.get('www-authenticate')).toBe('Bearer realm="RUNVAX"'); }
    finally { process.env.MCP_CONNECTIONS = '1'; }
  });
  it('health reports ready', async () => { expect(await (await health()).json()).toMatchObject({ ok: true, connections: true }); });
});

describe('registration', () => {
  it('refuses return addresses that could leak a code', async () => {
    for (const u of ['http://evil.test/cb', 'javascript:alert(1)', 'https://a.test/#x', 'https://u:p@a.test/', 'data:text/html,x', 'ftp://a.test/']) expect((await register({ redirect_uris: [u] })).status, u).toBe(400);
    expect((await register({ redirect_uris: [] })).status).toBe(400);
    expect((await register({ redirect_uris: ['http://localhost/callback'] })).status).toBe(201);
  });
});

describe('consent', () => {
  it('only our own page can answer, and only for someone signed in', async () => {
    expect((await consent({ approve: true }, 'https://evil.test')).status).toBe(403);
    who.id = ''; expect((await consent({ approve: true })).status).toBe(401); who.id = a.id;
  });
  it('never shares an organization the person is not in, or a permission the app did not ask for', async () => {
    expect((await connect([b.org]) as unknown as { error: string }).error).toMatch(/belong to/);
    expect((await connect([a.org, b.org]) as unknown as { error: string }).error).toMatch(/belong to/);
    const { client_id } = await (await register()).json(), k = pkce();
    await consent({ params: { response_type: 'code', client_id, redirect_uri: CALLBACK, scope: 'crm:read', code_challenge: k.challenge, code_challenge_method: 'S256' }, approve: true, orgIds: [a.org], scopes: ['crm:read', 'crm:update'] });
    expect((await prisma.mcpConnection.findFirstOrThrow({ where: { clientId: client_id } })).scopes).toEqual(['crm:read']);
  });
  it('one connection cannot mix two Business Accounts', async () => {
    const other = await prisma.businessAccount.create({ data: { name: 'Other', ownerUserId: `acc-${a.id}` } });
    const org2 = await prisma.organization.create({ data: { name: 'Second', slug: `second-${a.id}`, kind: 'business', businessAccountId: other.id } });
    await prisma.membership.create({ data: { orgId: org2.id, userId: a.id, role: 'admin' } });
    expect((await connect([a.org, org2.id]) as unknown as { error: string }).error).toMatch(/one Business Account/);
    const c = await connect([org2.id]); expect((await call(c.access, 'search_leads')).failed).toBe(false);
    await prisma.organization.update({ where: { id: org2.id }, data: { businessAccountId: null } });
    expect((await call(c.access, 'search_leads')).category).toBe('org_unavailable'); // it moved to another account
    await prisma.membership.deleteMany({ where: { orgId: org2.id } });
  });
  it('an unregistered return address is never redirected to; other mistakes go back to the app', async () => {
    const { client_id } = await (await register()).json(), p = { response_type: 'code', client_id, code_challenge: pkce().challenge, code_challenge_method: 'S256' };
    const evil = await consent({ params: { ...p, redirect_uri: 'https://evil.test/cb' }, approve: true, orgIds: [a.org], scopes: ['crm:read'] }); expect(evil.status).toBe(400); expect((await evil.json()).redirect).toBeUndefined();
    for (const [bad, code] of [[{ code_challenge_method: 'plain' }, 'invalid_request'], [{ code_challenge: undefined }, 'invalid_request'], [{ resource: 'https://other.test/mcp' }, 'invalid_target'], [{ response_type: 'token' }, 'unsupported_response_type']] as const) {
      const u = new URL((await (await consent({ params: { ...p, redirect_uri: CALLBACK, state: 'z', ...bad }, approve: true, orgIds: [a.org], scopes: ['crm:read'] })).json()).redirect); expect(u.searchParams.get('error')).toBe(code); expect(u.searchParams.get('state')).toBe('z'); expect(u.searchParams.get('iss')).toBe(APP); expect(u.searchParams.get('code')).toBeNull();
    }
    // Only an address owned by a product we recognise is returned to without a click.
    expect(await checkRequest({ ...p, redirect_uri: CALLBACK, response_type: 'token' })).toMatchObject({ ok: false, auto: true });
    const odd = (await (await register({ redirect_uris: ['https://unknown.test/cb'] })).json()).client_id;
    expect(await checkRequest({ ...p, client_id: odd, redirect_uri: 'https://unknown.test/cb', response_type: 'token' })).toMatchObject({ ok: false, auto: false });
    const no = await (await consent({ params: { ...p, redirect_uri: CALLBACK }, approve: false })).json(); expect(new URL(no.redirect).searchParams.get('error')).toBe('access_denied');
  });
});

describe('tokens', () => {
  it('a completed sign-in works, and the database holds no usable token', async () => {
    const c = await connect([a.org]); expect(c.granted).toMatchObject({ token_type: 'Bearer', expires_in: 3600, scope: allScopes().join(' ') });
    expect(new URL(c.redirect).searchParams.get('iss')).toBe(APP); expect((await list(c.access)).status).toBe(200);
    const rows = JSON.stringify(await prisma.mcpToken.findMany({ where: { connectionId: c.id } })); expect(rows).not.toContain(c.access); expect(rows).not.toContain(c.refresh);
    expect((await list(c.refresh)).status).toBe(401); // a refresh token is not an access token
  });
  it('a code works once; using it again ends the connection', async () => {
    const c = await connect([a.org]); const again = await token(c.form); expect(again.status).toBe(400); expect((await again.json()).error).toBe('invalid_grant'); expect((await list(c.access)).status).toBe(401);
  });
  it('a code needs the right verifier, app and return address, and burns on a wrong try', async () => {
    for (const bad of [{ code_verifier: pkce().verifier }, { redirect_uri: 'https://claude.ai/other' }]) {
      const { client_id } = await (await register()).json(), k = pkce(), params = { response_type: 'code', client_id, redirect_uri: CALLBACK, code_challenge: k.challenge, code_challenge_method: 'S256' };
      const code = new URL((await (await consent({ params, approve: true, orgIds: [a.org], scopes: ['crm:read'] })).json()).redirect).searchParams.get('code')!;
      const good = { grant_type: 'authorization_code', client_id, code, redirect_uri: CALLBACK, code_verifier: k.verifier };
      expect((await token({ ...good, client_id: 'someone-else' })).status).toBe(400);
      expect((await token({ ...good, ...bad })).status).toBe(400); expect((await token(good)).status).toBe(400);
    }
  });
  it('two uses of one code at the same moment give at most one pair', async () => {
    const { client_id } = await (await register()).json(), k = pkce(), params = { response_type: 'code', client_id, redirect_uri: CALLBACK, code_challenge: k.challenge, code_challenge_method: 'S256' };
    const code = new URL((await (await consent({ params, approve: true, orgIds: [a.org], scopes: ['crm:read'] })).json()).redirect).searchParams.get('code')!;
    const f = { grant_type: 'authorization_code', client_id, code, redirect_uri: CALLBACK, code_verifier: k.verifier };
    expect((await Promise.all([token(f), token(f), token(f)])).filter((r) => r.status === 200).length).toBeLessThanOrEqual(1);
    expect((await prisma.mcpConnection.findFirstOrThrow({ where: { clientId: client_id } })).status).toBe('revoked'); // and it stays ended
  });
  it('renews with a new pair each time; an old refresh token used later ends the connection', async () => {
    const c = await connect([a.org]), f = { grant_type: 'refresh_token', client_id: c.client_id, refresh_token: c.refresh };
    expect((await token({ ...f, client_id: 'x' })).status).toBe(400);
    const n = await (await token(f)).json(); expect(n.refresh_token).not.toBe(c.refresh); expect((await list(n.access_token)).status).toBe(200);
    expect((await token(f)).status).toBe(400); expect((await list(n.access_token)).status).toBe(200); // a quick retry is only refused
    await prisma.mcpToken.updateMany({ where: { connectionId: c.id, kind: 'refresh', usedAt: { not: null } }, data: { usedAt: new Date(Date.now() - 120_000) } });
    expect((await (await token(f)).json()).error).toBe('invalid_grant'); expect((await list(n.access_token)).status).toBe(401);
  });
  it('expiry, suspension and a password reset all stop access at once', async () => {
    const c = await connect([a.org]);
    await prisma.mcpToken.updateMany({ where: { connectionId: c.id, kind: 'access' }, data: { expiresAt: new Date(Date.now() - 1) } }); const r = await list(c.access); expect(r.status).toBe(401); expect(r.headers.get('www-authenticate')).toContain('invalid_token');
    const n = await (await token({ grant_type: 'refresh_token', client_id: c.client_id, refresh_token: c.refresh })).json(); expect((await list(n.access_token)).status).toBe(200);
    await prisma.user.update({ where: { id: a.id }, data: { isSuspended: true } }); expect((await list(n.access_token)).status).toBe(401); await prisma.user.update({ where: { id: a.id }, data: { isSuspended: false } });
    await prisma.user.update({ where: { id: a.id }, data: { sessionsValidFrom: new Date(Date.now() + 1000) } }); expect((await list(n.access_token)).status).toBe(401); expect((await token({ grant_type: 'refresh_token', client_id: c.client_id, refresh_token: n.refresh_token })).status).toBe(400);
    await prisma.user.update({ where: { id: a.id }, data: { sessionsValidFrom: null } });
  });
});

describe('ending a connection', () => {
  const req = (org: string, method = 'GET') => new NextRequest(`${APP}/api/client-acquisition/mcp-connections`, { method, headers: { 'x-org-id': org } });
  it('the app can give access back, and the person can disconnect', async () => {
    const c = await connect([a.org]); await revokePost(new NextRequest(`${APP}/api/oauth/revoke`, { method: 'POST', body: `token=${c.refresh}` })); expect((await list(c.access)).status).toBe(401);
    const d = await connect([a.org]); expect((await disconnect(req(a.org, 'DELETE'), { params: { id: d.id } })).status).toBe(200); expect((await list(d.access)).status).toBe(401);
    expect(await prisma.orgAuditLog.count({ where: { orgId: a.org, action: 'mcp.revoked', targetId: d.id } })).toBe(1);
  });
  it('an admin can remove a colleague’s access; an outsider and an ordinary member cannot; no token ever reaches the page', async () => {
    const g = await person('og', a.org, 'agent'), g2 = await person('og2', a.org, 'agent'); who.id = g.id; const c = await connect([a.org]);
    who.id = b.id; expect((await disconnect(req(b.org, 'DELETE'), { params: { id: c.id } })).status).toBe(404); expect(JSON.stringify(await (await settings(req(b.org))).json())).not.toContain(c.id);
    who.id = g2.id; expect((await disconnect(req(a.org, 'DELETE'), { params: { id: c.id } })).status).toBe(404); expect(JSON.stringify(await (await settings(req(a.org))).json())).not.toContain(c.id);
    await call(c.access, 'search_leads');
    who.id = a.id; const page = JSON.stringify(await (await settings(req(a.org))).json()); expect(page).toContain(c.id); expect(page).toContain('search_leads'); expect(page).not.toMatch(/rvx_mcp_|hash/);
    expect((await disconnect(req(a.org, 'DELETE'), { params: { id: c.id } })).status).toBe(200); expect((await list(c.access)).status).toBe(401);
  });
});

describe('protocol', () => {
  beforeAll(async () => { a = await person('oc'); who.id = a.id; }); // a fresh person: the consent screen limits how often one person can answer
  const M = 'io.modelcontextprotocol/', V = '2026-07-28';
  const now = (method: string, params: object = {}, h: Record<string, string> = {}, meta: object = {}) => [{ jsonrpc: '2.0', id: 7, method, params: { ...params, _meta: { [`${M}protocolVersion`]: V, [`${M}clientCapabilities`]: {}, ...meta } } }, { 'mcp-protocol-version': V, 'mcp-method': method, ...h }] as const;
  it('older clients: initialize, notification, list, ping', async () => {
    const { access } = await connect([a.org]);
    for (const v of ['2025-11-25', '2025-06-18', '2025-03-26']) { const r = await (await post({ jsonrpc: '2.0', id: 0, method: 'initialize', params: { protocolVersion: v, capabilities: {}, clientInfo: { name: 't', version: '1' } } }, access)).json(); expect(r.result.protocolVersion).toBe(v); expect(r.result.instructions).toContain('RUNVAX'); }
    const n = await post({ jsonrpc: '2.0', method: 'notifications/initialized' }, access); expect(n.status).toBe(202); expect(await n.text()).toBe('');
    expect((await (await post({ jsonrpc: '2.0', id: 'x', method: 'ping' }, access, { 'mcp-protocol-version': '2025-06-18' })).json()).result).toEqual({});
    expect((await post({ jsonrpc: '2.0', id: 1, method: 'ping' }, access, { 'mcp-protocol-version': '1999-01-01' })).status).toBe(400); expect(mcpGet().status).toBe(405);
  });
  it('2026-07-28 clients: discover, list and call, with the required fields', async () => {
    const { access } = await connect([a.org]);
    const send = async (x: ReturnType<typeof now>) => { const r = await post(x[0], access, x[1]); return { s: r.status, b: await r.json() }; };
    const d = await send(now('server/discover')); expect(d.b.result).toMatchObject({ resultType: 'complete', cacheScope: 'private' }); expect(d.b.result.supportedVersions[0]).toBe(V); expect(d.b.result._meta[`${M}serverInfo`].name).toBe('runvax');
    expect((await send(now('tools/list'))).b.result).toMatchObject({ resultType: 'complete', cacheScope: 'private', ttlMs: 300000 });
    expect((await send(now('tools/call', { name: 'list_organizations', arguments: {} }, { 'mcp-name': 'list_organizations' }))).b.result).toMatchObject({ resultType: 'complete', structuredContent: { organizations: [{ id: a.org }] } });
    expect(await send(now('tools/call', { name: 'list_organizations' }, { 'mcp-name': 'search_leads' }))).toMatchObject({ s: 400, b: { error: { code: -32020 } } });
    expect(await send(now('tools/list', {}, { 'mcp-method': 'ping' }))).toMatchObject({ s: 400, b: { error: { code: -32020 } } });
    expect(await send(now('initialized/none'))).toMatchObject({ s: 404, b: { error: { code: -32601 } } });
    expect(await send(now('tools/list', {}, { 'mcp-protocol-version': '2030-01-01' }, { [`${M}protocolVersion`]: '2030-01-01' }))).toMatchObject({ s: 400, b: { error: { code: -32022, data: { requested: '2030-01-01' } } } });
  });
  it('refuses unknown sites, huge bodies and broken JSON', async () => {
    const { access } = await connect([a.org]), m = { jsonrpc: '2.0', id: 1, method: 'ping' };
    expect((await post(m, access, { origin: 'https://evil.test' })).status).toBe(403); expect((await post(m, access, { origin: 'https://chatgpt.com' })).status).toBe(200);
    expect((await post({ ...m, params: { x: 'a'.repeat(300_000) } }, access)).status).toBe(413); expect((await post('nope', access)).status).toBe(400); expect((await post([], access)).status).toBe(400);
  });
});
