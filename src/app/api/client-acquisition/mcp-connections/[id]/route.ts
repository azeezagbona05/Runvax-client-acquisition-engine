import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { mcpConnectionsOn } from '@/lib/mcp/config';
import { revokeConnection, withdrawOrg } from '@/lib/mcp/connections';
import { requireOrg } from '@/lib/org/context';
import { atLeast } from '@/lib/org/roles';

export const dynamic = 'force-dynamic';

/** Your own connection ends completely. An owner or admin takes the selected organization out of a colleague's connection. */
export async function DELETE(req: NextRequest, { params }: { params: { id: string } }) {
  if (!mcpConnectionsOn()) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const g = await requireOrg(req); if (!g.ok) return g.response;
  const own = await prisma.mcpConnection.findFirst({ where: { id: params.id, userId: g.ctx.userId }, select: { id: true } });
  const done = own ? await revokeConnection(own.id, g.ctx.userId, 'person') : atLeast(g.ctx.role, 'admin') && (await withdrawOrg(params.id, g.ctx.orgId, g.ctx.userId));
  return done ? NextResponse.json({ ok: true }) : NextResponse.json({ error: 'Connection not found.' }, { status: 404 });
}
