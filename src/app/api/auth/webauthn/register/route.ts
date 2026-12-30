import { auditAccount } from '@/lib/audit/account';
import { NextRequest, NextResponse } from 'next/server';
import { getAppToken as getToken } from '@/lib/session';
import {
  generateRegistrationOptions,
  verifyRegistrationResponse,
} from '@simplewebauthn/server';
import type { RegistrationResponseJSON } from '@simplewebauthn/types';
import { prisma } from '@/lib/prisma';

export const dynamic = 'force-dynamic';

const RP_NAME = 'Runvax';

function getOriginAndRpId(req: NextRequest) {
  const configured = process.env.NEXT_PUBLIC_SITE_URL;
  const origin = configured || req.headers.get('origin') || 'http://localhost:3000';
  const rpId = new URL(origin).hostname;
  return { origin, rpId };
}

// GET — generate registration options (challenge)
export async function GET(req: NextRequest) {
  const token = await getToken({ req });
  const userId = (token?.id ?? token?.sub) as string | undefined;
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, email: true, name: true },
  });
  if (!user) return NextResponse.json({ error: 'User not found' }, { status: 404 });

  // Get existing credentials so we can exclude them
  const existing = await prisma.webAuthnCredential.findMany({
    where: { userId },
    select: { credentialId: true, transports: true },
  });

  const { rpId } = getOriginAndRpId(req);

  const options = await generateRegistrationOptions({
    rpName: RP_NAME,
    rpID: rpId,
    userName: user.email ?? user.id,
    userDisplayName: user.name ?? user.email ?? 'Runvax User',
    excludeCredentials: existing.map((c) => ({
      id: c.credentialId,
      transports: c.transports ? (JSON.parse(c.transports) as AuthenticatorTransport[]) : undefined,
    })),
    authenticatorSelection: {
      residentKey: 'preferred',
      // The after-login offer asks for this device's own Face ID / fingerprint, not a phone or security key.
      ...(req.nextUrl.searchParams.get('platform') ? { authenticatorAttachment: 'platform' as const } : {}),
      userVerification: 'preferred',
    },
  });

  // Store challenge in DB (expires in 5 min)
  await prisma.user.update({
    where: { id: userId },
    data: { webauthnChallenge: options.challenge } as object,
  }).catch(() => {
    // Column may not exist yet — ignore gracefully; we store in cookie instead
  });

  const res = NextResponse.json(options);
  res.cookies.set('wa_challenge', options.challenge, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    maxAge: 300,
    path: '/',
  });
  return res;
}

// POST — verify registration response
export async function POST(req: NextRequest) {
  const token = await getToken({ req });
  const userId = (token?.id ?? token?.sub) as string | undefined;
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const challenge = req.cookies.get('wa_challenge')?.value;
  if (!challenge) return NextResponse.json({ error: 'Challenge expired — try again' }, { status: 400 });

  const body = await req.json() as { response: RegistrationResponseJSON; deviceName?: string };

  const { origin, rpId } = getOriginAndRpId(req);

  let verification;
  try {
    verification = await verifyRegistrationResponse({
      response: body.response,
      expectedChallenge: challenge,
      expectedOrigin: origin,
      expectedRPID: rpId,
      requireUserVerification: true,
    });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 400 });
  }

  if (!verification.verified || !verification.registrationInfo) {
    return NextResponse.json({ error: 'Verification failed' }, { status: 400 });
  }

  const { credential } = verification.registrationInfo;

  await prisma.webAuthnCredential.create({
    data: {
      userId,
      credentialId: credential.id,
      publicKey: Buffer.from(credential.publicKey),
      counter: credential.counter,
      transports: credential.transports ? JSON.stringify(credential.transports) : null,
      deviceName: body.deviceName ?? 'Device',
    },
  });

  await auditAccount(userId, { action: 'auth.mfa_changed', description: 'Added a passkey', meta: { change: 'added', device: (body.deviceName ?? 'Device').slice(0, 40) } }, req);
  const res = NextResponse.json({ ok: true });
  res.cookies.delete('wa_challenge');
  return res;
}
