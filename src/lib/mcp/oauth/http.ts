import { NextResponse } from 'next/server';
import { issuer, resourceUrl } from '../config';
import { allScopes } from '../scopes';

/** Public, unauthenticated OAuth documents and answers. Readable by any site: they hold nothing private and use no cookies. */
export const open = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Content-Type, MCP-Protocol-Version', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS' };
export const oauthJson = (body: unknown, status = 200, headers: Record<string, string> = {}) => NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store', Pragma: 'no-cache', ...open, ...headers } });
export const oauthError = (error: string, error_description: string, status = 400, headers: Record<string, string> = {}) => oauthJson({ error, error_description }, status, headers);
export const preflight = () => new NextResponse(null, { status: 204, headers: open });
export const off = () => NextResponse.json({ error: 'Not found' }, { status: 404 });

/** RFC 9728: which sign-in service this MCP address trusts. */
export const resourceMetadata = () => ({ resource: resourceUrl(), authorization_servers: [issuer()], scopes_supported: allScopes(), bearer_methods_supported: ['header'], resource_name: 'RUNVAX', resource_documentation: `${issuer()}/developers/mcp` });

/** RFC 8414: how to sign in. */
export const serverMetadata = () => ({
  issuer: issuer(), authorization_endpoint: `${issuer()}/oauth/authorize`, token_endpoint: `${issuer()}/api/oauth/token`, registration_endpoint: `${issuer()}/api/oauth/register`, revocation_endpoint: `${issuer()}/api/oauth/revoke`,
  scopes_supported: allScopes(), response_types_supported: ['code'], response_modes_supported: ['query'], grant_types_supported: ['authorization_code', 'refresh_token'],
  token_endpoint_auth_methods_supported: ['none'], revocation_endpoint_auth_methods_supported: ['none'], code_challenge_methods_supported: ['S256'],
  client_id_metadata_document_supported: true, authorization_response_iss_parameter_supported: true, service_documentation: `${issuer()}/developers/mcp`,
});

/** Tolerates a trailing slash and nothing else: a token is only ever made for this server. */
export const resourceOk = (v: string | null | undefined) => !v || v.replace(/\/$/, '') === resourceUrl();
