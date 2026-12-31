import { mcpConnectionsOn } from '@/lib/mcp/config';
import { oauthJson, off, preflight, serverMetadata } from '@/lib/mcp/oauth/http';

export const dynamic = 'force-dynamic';
export const GET = () => (mcpConnectionsOn() ? oauthJson(serverMetadata()) : off());
export const OPTIONS = preflight;
