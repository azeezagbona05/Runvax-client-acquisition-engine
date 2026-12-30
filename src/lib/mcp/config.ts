import { getAppUrl } from '@/lib/url';

/** AI-assistant connections (OAuth) are off until MCP_CONNECTIONS=1, which needs migration 71. The older personal token keeps working either way. */
export const mcpConnectionsOn = () => process.env.MCP_CONNECTIONS === '1';

const base = () => getAppUrl().replace(/\/+$/, '');
/** The authorization server's identity. Clients compare it character by character, so it never has a trailing slash. */
export const issuer = base;
/** The one address AI apps connect to, and the only audience our tokens are made for. */
export const resourceUrl = () => `${base()}/api/mcp`;
export const metadataUrl = () => `${base()}/.well-known/oauth-protected-resource/api/mcp`;

export const CODE_TTL_MS = 5 * 60_000;
export const ACCESS_TTL_MS = 60 * 60_000;
export const REFRESH_TTL_MS = 60 * 86_400_000;
/** A reused refresh token inside this window is a client retrying; after it, it is treated as stolen. */
export const REUSE_GRACE_MS = 60_000;

export const MAX_BODY_BYTES = 256 * 1024;
export const TOOL_TIMEOUT_MS = 24_000;
export const CALLS_PER_MINUTE = 120;
export const LOG_KEEP_DAYS = 180;
