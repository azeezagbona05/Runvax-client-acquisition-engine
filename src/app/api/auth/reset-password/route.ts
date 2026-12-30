import { NextRequest, NextResponse } from 'next/server';
import bcrypt from 'bcryptjs';
import { auditAccount } from '@/lib/audit/account';
import { prisma } from '@/lib/prisma';
import { forgetSessionCache } from '@/lib/session';
import { sharedRateLimit } from '@/lib/sharedLimit';
import { getIp } from '@/lib/rateLimiter';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  if (!(await sharedRateLimit(`reset:${getIp(req)}`, { maxRequests: 10, windowMs: 15 * 60_000 })).ok) return NextResponse.json({ error: 'Too many attempts. Try again in a few minutes.' }, { status: 429 });
  const { token, password } = await req.json() as { token: string; password: string };

  if (!token || !password) {
    return NextResponse.json({ error: 'Token and password required' }, { status: 400 });
  }
  if (password.length < 8) {
    return NextResponse.json({ error: 'Password must be at least 8 characters' }, { status: 400 });
  }

  const record = await prisma.passwordResetToken.findUnique({ where: { token } });

  if (!record) {
    return NextResponse.json({ error: 'Invalid or expired reset link' }, { status: 400 });
  }
  if (record.usedAt) {
    return NextResponse.json({ error: 'This reset link has already been used' }, { status: 400 });
  }
  if (record.expiresAt < new Date()) {
    return NextResponse.json({ error: 'Reset link has expired. Request a new one.' }, { status: 400 });
  }

  const hash = await bcrypt.hash(password, 12);

  await prisma.$transaction([
    prisma.user.update({
      where: { id: record.userId },
      data: { password: hash, sessionsValidFrom: new Date() },
    }),
    prisma.passwordResetToken.update({
      where: { token },
      data: { usedAt: new Date() },
    }),
  ]);

  forgetSessionCache(record.userId);
  await auditAccount(record.userId, { action: 'auth.password_reset', meta: { via: 'email link' } }, req);
  return NextResponse.json({ ok: true });
}
