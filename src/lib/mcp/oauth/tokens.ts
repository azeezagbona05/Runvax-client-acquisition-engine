import crypto from 'node:crypto';
import { prisma } from '@/lib/prisma';
import { ACCESS_TTL_MS, CODE_TTL_MS, REFRESH_TTL_MS, REUSE_GRACE_MS } from '../config';
import { cleanScopes } from '../scopes';
import { revokeConnection } from '../connections';
import { redirectAllowed } from './clients';

/**
 * Codes and tokens. Each is random and stored only as a SHA-256, so the database never holds anything that opens an account.
 * They are looked up on every request, so revoking takes effect at once.
 */
type Kind = 'code' | 'access' | 'refresh';
const PREFIX: Record<Kind, string> = { code: 'rvx_mcp_code_', access: 'rvx_mcp_at_', refresh: 'rvx_mcp_rt_' };
export const sha = (t: string) => crypto.createHash('sha256').update(t).digest('hex');
const make = (k: Kind) => PREFIX[k] + crypto.randomBytes(32).toString('base64url');
const looksLike = (k: Kind, t: unknown): t is string => typeof t === 'string' && t.length === PREFIX[k].length + 43 && t.startsWith(PREFIX[k]);

export class GrantError extends Error { constructor(public code: 'invalid_grant' | 'invalid_request' | 'invalid_client' | 'unsupported_grant_type', message: string) { super(message); } }

export async function issueCode(connectionId: string, redirectUri: string, codeChallenge: string): Promise<string> {
  const code = make('code');
  await prisma.mcpToken.create({ data: { connectionId, kind: 'code', hash: sha(code), expiresAt: new Date(Date.now() + CODE_TTL_MS), redirectUri, codeChallenge } });
  return code;
}

async function issuePair(connectionId: string, scopes: string[]) {
  const access = make('access'), refresh = make('refresh'), now = Date.now();
  await prisma.mcpToken.createMany({ data: [
    { connectionId, kind: 'access', hash: sha(access), expiresAt: new Date(now + ACCESS_TTL_MS) },
    { connectionId, kind: 'refresh', hash: sha(refresh), expiresAt: new Date(now + REFRESH_TTL_MS) },
  ] });
  // Used refresh tokens are kept until they expire: that is how a stolen one is recognised.
  await prisma.mcpToken.deleteMany({ where: { connectionId, expiresAt: { lt: new Date(now - 86_400_000) } } }).catch(() => undefined);
  return { access_token: access, token_type: 'Bearer', expires_in: ACCESS_TTL_MS / 1000, refresh_token: refresh, scope: scopes.join(' ') };
}

const bad = (m: string) => new GrantError('invalid_grant', m);

export async function exchangeCode(p: { code?: string; clientId?: string; redirectUri?: string; verifier?: string }) {
  if (!looksLike('code', p.code)) throw bad('That code is not valid.');
  if (!p.verifier || !/^[A-Za-z0-9._~-]{43,128}$/.test(p.verifier)) throw new GrantError('invalid_request', 'code_verifier is required.');
  const row = await prisma.mcpToken.findUnique({ where: { hash: sha(p.code) }, include: { connection: true } });
  if (!row || row.kind !== 'code' || row.connection.clientId !== p.clientId) throw bad('That code is not valid.');
  // Claimed before anything else is checked: a code gets one try, whether or not it succeeds.
  const claimed = await prisma.mcpToken.updateMany({ where: { id: row.id, usedAt: null }, data: { usedAt: new Date() } });
  if (!claimed.count) { await revokeConnection(row.connectionId, null, 'code_reused'); throw bad('That code was already used.'); }
  if (row.expiresAt.getTime() <= Date.now() || row.connection.status !== 'pending') throw bad('That code has expired.');
  if (!p.redirectUri || !redirectAllowed([row.redirectUri!], p.redirectUri)) throw bad('redirect_uri does not match.');
  const challenge = crypto.createHash('sha256').update(p.verifier).digest('base64url');
  if (challenge !== row.codeChallenge) throw bad('code_verifier does not match.');
  // Only from 'pending': if the same code was tried twice at once, the other try has already ended this connection and it must stay ended.
  const opened = await prisma.mcpConnection.updateMany({ where: { id: row.connectionId, status: 'pending' }, data: { status: 'active', lastUsedAt: new Date() } });
  if (!opened.count) throw bad('That code was already used.');
  return issuePair(row.connectionId, cleanScopes(row.connection.scopes));
}

export async function refreshTokens(p: { token?: string; clientId?: string }) {
  if (!looksLike('refresh', p.token)) throw bad('That refresh token is not valid.');
  const row = await prisma.mcpToken.findUnique({ where: { hash: sha(p.token) }, include: { connection: true } });
  if (!row || row.kind !== 'refresh' || row.connection.clientId !== p.clientId || row.connection.status !== 'active' || row.expiresAt.getTime() <= Date.now()) throw bad('That refresh token is no longer valid. Connect again.');
  if (!(await userMayConnect(row.connection.userId, row.connection.createdAt))) throw bad('This account can no longer use the connection. Connect again.');
  const claimed = await prisma.mcpToken.updateMany({ where: { id: row.id, usedAt: null }, data: { usedAt: new Date() } });
  if (!claimed.count) {
    const used = row.usedAt ?? (await prisma.mcpToken.findUnique({ where: { id: row.id }, select: { usedAt: true } }))?.usedAt;
    if (used && Date.now() - used.getTime() > REUSE_GRACE_MS) await revokeConnection(row.connectionId, null, 'token_reused');
    throw bad('That refresh token was already used.');
  }
  return issuePair(row.connectionId, cleanScopes(row.connection.scopes));
}

/** RFC 7009: ending either token ends the connection. Unknown tokens are not an error, so nothing is revealed. */
export async function revokeByToken(token: unknown, clientId: unknown) {
  if (!looksLike('access', token) && !looksLike('refresh', token)) return;
  const row = await prisma.mcpToken.findUnique({ where: { hash: sha(token) }, select: { connectionId: true, connection: { select: { clientId: true, userId: true } } } });
  if (row && (clientId === undefined || row.connection.clientId === clientId)) await revokeConnection(row.connectionId, row.connection.userId, 'client');
}

/** The person must still be here, verified and not suspended, and must not have ended their sessions (a password reset) since they agreed. */
export async function userMayConnect(userId: string, since: Date): Promise<boolean> {
  const u = await prisma.user.findUnique({ where: { id: userId }, select: { isSuspended: true, emailVerified: true, sessionsValidFrom: true } });
  return !!u && !u.isSuspended && !!u.emailVerified && !(u.sessionsValidFrom && since < u.sessionsValidFrom);
}

export interface Session { connectionId: string; userId: string; clientName: string; accountId: string | null; scopes: string[] }

export const isConnectionToken = (t: string) => t.startsWith('rvx_mcp_');

/** Who a request is from, or null. Read from the database every time: expiry, revocation and suspension all apply at once. */
export async function authenticate(token: string): Promise<Session | null> {
  if (!looksLike('access', token)) return null;
  const row = await prisma.mcpToken.findUnique({ where: { hash: sha(token) }, include: { connection: true } });
  if (!row || row.kind !== 'access' || row.expiresAt.getTime() <= Date.now() || row.connection.status !== 'active') return null;
  const c = row.connection;
  if (!(await userMayConnect(c.userId, c.createdAt))) return null;
  if (!c.lastUsedAt || Date.now() - c.lastUsedAt.getTime() > 60_000) await prisma.mcpConnection.update({ where: { id: c.id }, data: { lastUsedAt: new Date() } }).catch(() => undefined);
  return { connectionId: c.id, userId: c.userId, clientName: c.clientName, accountId: c.businessAccountId, scopes: cleanScopes(c.scopes) };
}
