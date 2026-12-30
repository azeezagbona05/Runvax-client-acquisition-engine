import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { mcpConnectionsOn } from '@/lib/mcp/config';
import { MODERN_VERSION, SERVER_INFO, SUPPORTED_VERSIONS } from '@/lib/mcp/server';

export const dynamic = 'force-dynamic';

/** Is the MCP service up (it answered) and ready (its tables answer)? Nothing about any customer. */
export async function GET() {
  const connections = mcpConnectionsOn();
  const ready = !connections || (await prisma.mcpConnection.findFirst({ select: { id: true } }).then(() => true, () => false));
  return NextResponse.json({ ok: ready, ready, connections, version: SERVER_INFO.version, protocolVersions: [MODERN_VERSION, ...SUPPORTED_VERSIONS] }, { status: ready ? 200 : 503, headers: { 'Cache-Control': 'no-store' } });
}
