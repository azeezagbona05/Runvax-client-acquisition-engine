import { mcpConnectionsOn, metadataUrl } from './config';
import { INSTRUCTIONS } from './instructions';
import { TOOLS } from './personalTools';
import { describe } from './registry';
import { logDenied, runTool, type ToolResult } from './run';
import { allTools, findTool } from './tools';
import type { Session } from './oauth/tokens';

/**
 * The MCP protocol, and nothing else: what a message means and how to answer it. Stateless, over Streamable HTTP. Two generations of
 * clients use the one address: those that start with `initialize` (up to 2025-11-25) and those that describe themselves on every request
 * (2026-07-28). The tools behind both are the same.
 */
export const MODERN_VERSION = '2026-07-28';
export const SUPPORTED_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
export const SERVER_INFO = { name: 'runvax', title: 'RUNVAX', version: '2.0.0' };
const CAPABILITIES = { tools: { listChanged: false } };
const PERSONAL_INSTRUCTIONS = 'RUNVAX is a B2B client-acquisition platform. These tools read the connected account\'s campaigns, prospect replies, AI agents, assistant leads and articles. They never send anything or change anything.';
const M = 'io.modelcontextprotocol/';

type Id = string | number | null;
export interface Rpc { jsonrpc?: string; id?: Id; method?: string; params?: Record<string, unknown> }
export interface RpcAnswer { jsonrpc: '2.0'; id: Id; result?: unknown; error?: { code: number; message: string; data?: unknown } }
const ok = (id: Id, result: unknown): RpcAnswer => ({ jsonrpc: '2.0', id, result });
export const rpcError = (id: Id, code: number, message: string, data?: unknown): RpcAnswer => ({ jsonrpc: '2.0', id, error: { code, message, ...(data === undefined ? {} : { data }) } });

/** What a caller can see and use. The older personal token and a signed-in connection each make one. */
interface Toolbox { instructions: string; list(): unknown[]; call(name: string, args: unknown): Promise<ToolResult | null | { needs: string }> }

/** The older personal token: one account, six read-only tools, exactly as before. */
const personal = (userId: string): Toolbox => ({
  instructions: PERSONAL_INSTRUCTIONS,
  list: () => TOOLS.map((t) => ({ name: t.name, description: t.description, inputSchema: t.inputSchema, annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false } })),
  async call(name, args) {
    const tool = TOOLS.find((t) => t.name === name); if (!tool) return null;
    try { const data = await tool.run((args ?? {}) as Record<string, unknown>, userId); return { content: [{ type: 'text', text: JSON.stringify(data, null, 2) }], isError: !!(data as { error?: unknown })?.error }; }
    catch { return { content: [{ type: 'text', text: 'RUNVAX could not complete that request. Try again in a moment.' }], isError: true }; }
  },
});

/** A signed-in connection: only the tools its permissions cover are listed, and asking for another says which permission it needs. */
const connected = (s: Session): Toolbox => ({
  instructions: INSTRUCTIONS,
  list: () => allTools().filter((t) => !t.scope || s.scopes.includes(t.scope)).map(describe),
  async call(name, args) {
    const tool = findTool(name); if (!tool) return null;
    if (tool.scope && !s.scopes.includes(tool.scope)) { await logDenied(s, tool); return { needs: tool.scope }; }
    return runTool(s, tool, args);
  },
});

export type Caller = { userId: string } | { session: Session };
const boxOf = (c: Caller) => ('session' in c ? connected(c.session) : personal(c.userId));

export interface HttpAnswer { status: number; body: RpcAnswer | null; headers?: Record<string, string> }
const challenge = (scope: string) => `Bearer error="insufficient_scope", scope="${scope}", resource_metadata="${metadataUrl()}", error_description="The person has not allowed this"`;

async function callTool(id: Id, box: Toolbox, params: Record<string, unknown> | undefined): Promise<HttpAnswer> {
  const r = await box.call(String(params?.name ?? ''), params?.arguments);
  if (!r) return { status: 200, body: rpcError(id, -32602, `Unknown tool: ${String(params?.name ?? '')}`.slice(0, 120)) };
  if ('needs' in r) return { status: 403, body: rpcError(id, -32001, `This needs the ${r.needs} permission. The person can reconnect RUNVAX and allow it.`), headers: { 'WWW-Authenticate': challenge(r.needs) } };
  return { status: 200, body: ok(id, r) };
}

/** Clients that began with `initialize`. */
async function legacy(msg: Rpc, box: Toolbox): Promise<HttpAnswer> {
  const isNote = msg.id === undefined, id = msg.id ?? null;
  if (isNote) return { status: 202, body: null };
  switch (msg.method) {
    case 'initialize': {
      const asked = String(msg.params?.protocolVersion ?? '');
      return { status: 200, body: ok(id, { protocolVersion: SUPPORTED_VERSIONS.includes(asked) ? asked : SUPPORTED_VERSIONS[0], capabilities: CAPABILITIES, serverInfo: SERVER_INFO, instructions: box.instructions }) };
    }
    case 'ping': return { status: 200, body: ok(id, {}) };
    case 'tools/list': return { status: 200, body: ok(id, { tools: box.list() }) };
    case 'tools/call': return callTool(id, box, msg.params);
    default: return { status: 200, body: rpcError(id, -32601, 'Method not found') };
  }
}

const decodeHeader = (v: string | null) => { const m = v && /^=\?base64\?([A-Za-z0-9+/=]*)\?=$/.exec(v); return m ? Buffer.from(m[1], 'base64').toString('utf8') : v; };

/** Clients of the 2026-07-28 protocol: no handshake; each request says who it is, and its headers must agree with its body. */
async function modern(msg: Rpc, box: Toolbox, h: Pick<Headers, 'get'>): Promise<HttpAnswer> {
  if (msg.id === undefined) return { status: 202, body: null };
  const id = msg.id, meta = (msg.params?._meta ?? {}) as Record<string, unknown>, version = meta[`${M}protocolVersion`];
  const bad = (code: number, message: string, data?: unknown): HttpAnswer => ({ status: 400, body: rpcError(id, code, message, data) });
  if (typeof version !== 'string' || typeof meta[`${M}clientCapabilities`] !== 'object' || !meta[`${M}clientCapabilities`]) return bad(-32602, 'Each request needs its protocol version and client capabilities in _meta.');
  if (h.get('mcp-protocol-version') !== version) return bad(-32020, 'Header mismatch: MCP-Protocol-Version does not match the request.');
  if (version !== MODERN_VERSION) return bad(-32022, 'Unsupported protocol version', { supported: [MODERN_VERSION, ...SUPPORTED_VERSIONS], requested: version });
  if (h.get('mcp-method') !== msg.method) return bad(-32020, 'Header mismatch: Mcp-Method does not match the request.');
  if (msg.method === 'tools/call' && decodeHeader(h.get('mcp-name')) !== msg.params?.name) return bad(-32020, 'Header mismatch: Mcp-Name does not match the request.');
  const done = (result: object): HttpAnswer => ({ status: 200, body: ok(id, { resultType: 'complete', ...result, _meta: { ...(result as { _meta?: object })._meta, [`${M}serverInfo`]: SERVER_INFO } }) });
  // What a caller sees depends on what they were allowed, so nobody else may reuse a stored copy.
  const cache = { ttlMs: 300_000, cacheScope: 'private' };
  switch (msg.method) {
    case 'server/discover': return done({ supportedVersions: [MODERN_VERSION, ...SUPPORTED_VERSIONS], capabilities: CAPABILITIES, instructions: box.instructions, ...cache });
    case 'tools/list': return done({ tools: box.list(), ...cache });
    case 'tools/call': { const r = await callTool(id, box, msg.params); return r.body?.result ? done(r.body.result as object) : r; }
    default: return { status: 404, body: rpcError(id, -32601, 'Method not found') };
  }
}

const valid = (m: Rpc) => !!m && typeof m === 'object' && !Array.isArray(m) && m.jsonrpc === '2.0' && typeof m.method === 'string' && (m.id === undefined || typeof m.id === 'string' || typeof m.id === 'number');

/** One message in, one answer out, with the HTTP status that goes with it. */
export async function handle(msg: Rpc, caller: Caller, h: Pick<Headers, 'get'>): Promise<HttpAnswer> {
  if (!valid(msg)) return { status: 400, body: rpcError(null, -32600, 'Invalid request') };
  const box = boxOf(caller), header = h.get('mcp-protocol-version');
  const meta = msg.params?._meta as Record<string, unknown> | undefined;
  if (msg.method !== 'initialize' && (header === MODERN_VERSION || meta?.[`${M}protocolVersion`] !== undefined || msg.method === 'server/discover')) return modern(msg, box, h);
  if (header && msg.method !== 'initialize' && !SUPPORTED_VERSIONS.includes(header)) return { status: 400, body: rpcError(msg.id ?? null, -32022, 'Unsupported protocol version', { supported: [MODERN_VERSION, ...SUPPORTED_VERSIONS], requested: header }) };
  return legacy(msg, box);
}

const NO_HEADERS = { get: () => null };
/** One message for the older personal token (null for a notification, which gets no reply). */
export async function handleRpc(msg: Rpc, userId: string): Promise<RpcAnswer | null> { return (await handle(msg, { userId }, NO_HEADERS)).body; }

/** Asks a client that is not signed in to do so, and says where. */
export function unauthorizedHeader(scopes: string[], invalid: boolean): string {
  if (!mcpConnectionsOn()) return 'Bearer realm="RUNVAX"';
  return `Bearer resource_metadata="${metadataUrl()}", scope="${scopes.join(' ')}"${invalid ? ', error="invalid_token", error_description="The token is wrong, expired or was revoked"' : ''}`;
}
