import { auditAccount } from '@/lib/audit/account';
import { NextRequest, NextResponse } from 'next/server';
import { getAppToken as getToken } from '@/lib/session';
import { prisma } from '@/lib/prisma';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const token = await getToken({ req });
  const userId = (token?.id ?? token?.sub) as string | undefined;
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const creds = await prisma.webAuthnCredential.findMany({
    where: { userId },
    select: { id: true, deviceName: true, createdAt: true },
    orderBy: { createdAt: 'desc' },
  });

  return NextResponse.json(creds);
}

export async function DELETE(req: NextRequest) {
  const token = await getToken({ req });
  const userId = (token?.id ?? token?.sub) as string | undefined;
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { id } = await req.json() as { id: string };
  const gone = await prisma.webAuthnCredential.deleteMany({ where: { id, userId } });
  if (gone.count) await auditAccount(userId, { action: 'auth.mfa_changed', description: 'Removed a passkey', meta: { change: 'removed' } }, req);
  return NextResponse.json({ ok: true });
}
