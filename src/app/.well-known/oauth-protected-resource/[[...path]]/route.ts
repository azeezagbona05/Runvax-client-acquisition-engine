import { mcpConnectionsOn } from '@/lib/mcp/config';
import { oauthJson, off, preflight, resourceMetadata } from '@/lib/mcp/oauth/http';

export const dynamic = 'force-dynamic';
/** Answers at the root and at the address that matches /api/mcp; any other path is not one of ours. */
export const GET = (_: Request, { params }: { params: { path?: string[] } }) => (mcpConnectionsOn() && ['', 'api/mcp'].includes((params.path ?? []).join('/')) ? oauthJson(resourceMetadata()) : off());
export const OPTIONS = preflight;
