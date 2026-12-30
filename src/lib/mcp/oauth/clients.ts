import crypto from 'node:crypto';
import { prisma } from '@/lib/prisma';
import { assertPublicHttpUrl } from '@/lib/safeFetch';

/**
 * AI apps that may ask to connect. Two ways in, both from the MCP authorization spec: the app registers itself (RFC 7591), or its client id
 * is the address of a page describing it. Either way the app is a public client (no secret; PKCE is required) and its name is only what it
 * calls itself, so the consent screen always shows where the person will be sent back to as well.
 */
export interface Client { clientId: string; name: string; redirectUris: string[] }
export class ClientError extends Error { constructor(public code: 'invalid_redirect_uri' | 'invalid_client_metadata' | 'invalid_client', message: string) { super(message); } }

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);
/** Desktop editors that open themselves through their own link type. */
const APP_SCHEMES = new Set(['cursor:', 'vscode:', 'vscode-insiders:']);
const MAX_URIS = 10, CIMD_FRESH_MS = 86_400_000;

export function validRedirect(raw: unknown): raw is string {
  if (typeof raw !== 'string' || raw.length > 500 || /[\s\\]/.test(raw)) return false;
  let u: URL; try { u = new URL(raw); } catch { return false; }
  if (u.hash || u.username || u.password) return false;
  return u.protocol === 'https:' || (u.protocol === 'http:' && LOOPBACK.has(u.hostname)) || APP_SCHEMES.has(u.protocol);
}

/** Exact match, except that an app on the person's own computer may use any port (RFC 8252). */
export function redirectAllowed(registered: string[], asked: string): boolean {
  if (!validRedirect(asked)) return false;
  if (registered.includes(asked)) return true;
  const a = new URL(asked);
  if (a.protocol !== 'http:') return false;
  return registered.some((r) => { try { const u = new URL(r); return u.protocol === 'http:' && LOOPBACK.has(u.hostname) && u.hostname === a.hostname && u.pathname === a.pathname && u.search === a.search; } catch { return false; } });
}

/** Who is really on the other end: the host the answer goes to. */
export function redirectHost(uri: string): string { const u = new URL(uri); return LOOPBACK.has(u.hostname) ? 'an app on your computer' : u.protocol === 'https:' ? u.hostname : `${u.protocol.slice(0, -1)} on your computer`; }

const KNOWN_HOSTS: Record<string, string> = { 'claude.ai': 'Claude', 'claude.com': 'Claude', 'chatgpt.com': 'ChatGPT', 'chat.openai.com': 'ChatGPT' };
/** The product name when the answer goes to an address that product owns; null means the name is only what the app says about itself. */
export const knownApp = (uri: string): string | null => { try { const u = new URL(uri); return u.protocol === 'https:' ? KNOWN_HOSTS[u.hostname] ?? null : null; } catch { return null; } };

const cleanName = (v: unknown) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 80) : '') || 'Unnamed app';

function readMetadata(b: Record<string, unknown>): { name: string; redirectUris: string[] } {
  const uris = b.redirect_uris;
  if (!Array.isArray(uris) || !uris.length || uris.length > MAX_URIS || !uris.every(validRedirect)) throw new ClientError('invalid_redirect_uri', `redirect_uris must be 1 to ${MAX_URIS} https addresses, or http on localhost.`);
  const has = (k: string, need: string) => b[k] === undefined || (Array.isArray(b[k]) && (b[k] as unknown[]).includes(need));
  if (!has('grant_types', 'authorization_code') || !has('response_types', 'code')) throw new ClientError('invalid_client_metadata', 'Only the authorization code flow is supported.');
  return { name: cleanName(b.client_name), redirectUris: uris as string[] };
}

export async function registerClient(body: Record<string, unknown>): Promise<Client> {
  const m = readMetadata(body);
  const clientId = `rvxc_${crypto.randomBytes(18).toString('base64url')}`;
  await prisma.mcpClient.create({ data: { clientId, kind: 'dcr', name: m.name, redirectUris: m.redirectUris } });
  // Registrations that nobody ever finished are cleared out now and then.
  if (Math.random() < 0.02) void prisma.mcpClient.deleteMany({ where: { lastUsedAt: null, createdAt: { lt: new Date(Date.now() - 30 * 86_400_000) } } }).catch(() => {});
  return { clientId, ...m };
}

export const isMetadataUrl = (id: string) => { try { const u = new URL(id); return u.protocol === 'https:' && u.pathname.length > 1 && !u.hash && !u.username && !u.port && id.length <= 255; } catch { return false; } };

/** Reads a client's own page. Public https addresses only, no redirects, small and quick. */
async function fetchMetadata(clientId: string): Promise<{ name: string; redirectUris: string[] }> {
  let doc: Record<string, unknown>;
  try {
    const url = await assertPublicHttpUrl(clientId);
    const res = await fetch(url, { redirect: 'error', headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(5000), cache: 'no-store' });
    if (!res.ok || Number(res.headers.get('content-length') ?? 0) > 20_000) throw new Error('unreadable');
    const text = await res.text(); if (text.length > 20_000) throw new Error('too large');
    doc = JSON.parse(text) as Record<string, unknown>;
  } catch { throw new ClientError('invalid_client', 'The app’s details could not be read.'); }
  if (!doc || typeof doc !== 'object' || doc.client_id !== clientId) throw new ClientError('invalid_client', 'The app’s details do not match its address.');
  return readMetadata(doc);
}

export async function findClient(clientId: unknown): Promise<Client> {
  if (typeof clientId !== 'string' || !clientId || clientId.length > 255) throw new ClientError('invalid_client', 'Unknown app.');
  const row = await prisma.mcpClient.findUnique({ where: { clientId } });
  if (row && (row.kind === 'dcr' || Date.now() - row.refreshedAt.getTime() < CIMD_FRESH_MS)) return { clientId, name: row.name, redirectUris: row.redirectUris as string[] };
  if (!isMetadataUrl(clientId)) throw new ClientError('invalid_client', 'Unknown app. Remove the connection in your AI assistant and add it again.');
  const m = await fetchMetadata(clientId);
  await prisma.mcpClient.upsert({ where: { clientId }, create: { clientId, kind: 'cimd', name: m.name, redirectUris: m.redirectUris }, update: { name: m.name, redirectUris: m.redirectUris, refreshedAt: new Date() } });
  return { clientId, ...m };
}
