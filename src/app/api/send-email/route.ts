import { NextRequest, NextResponse } from 'next/server';
import { openSecret } from '@/lib/integrations/crypto';
import nodemailer from 'nodemailer';
import { getAppToken as getToken } from '@/lib/session';
import { prisma } from '@/lib/prisma';
import { getEffectiveProfile } from '@/lib/userProfile';
import { requireFeature } from '@/lib/usage';
import { ownerScope } from '@/lib/org/scope';
import { checkRecipient } from '@/lib/acquisition/recipientGuard';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  // Signed-in, non-suspended users only — without this the platform SMTP
  // fallback below would relay mail for anyone.
  const token = await getToken({ req });
  const userId = (token?.id ?? token?.sub) as string | undefined;
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const account = await prisma.user.findUnique({ where: { id: userId }, select: { isSuspended: true } });
  if (!account) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (account.isSuspended) return NextResponse.json({ error: 'Account suspended' }, { status: 403 });

  const { to, subject, body, fromName, bulk } = await req.json() as {
    to: string; subject: string; body: string; fromName?: string; bulk?: boolean;
  };

  if (!to || !subject || !body) {
    return NextResponse.json({ error: 'Missing required fields: to, subject, body' }, { status: 400 });
  }

  // One address per send: the recipient check below looks up exactly what is given, so a list would slip past it.
  if (!/^[^\s,;<>"]+@[^\s,;<>"]+$/.test(to.trim())) return NextResponse.json({ error: 'Enter one email address.' }, { status: 400 });

  // Industry Acquisition clinics and suppressed recipients are never messaged from here.
  const verdict = await checkRecipient(userId, { email: to, orgId: (await ownerScope(req, userId)).orgId });
  if (!verdict.allowed) return NextResponse.json({ error: verdict.message, code: verdict.code }, { status: verdict.status });

  // Bulk (Email Blast) is a Pro feature; single direct sends stay open to all plans.
  if (bulk) {
    const gate = await requireFeature(req, 'emailBlast');
    if (!gate.ok) return gate.error!;
  }

  // Try user's custom SMTP first, fall back to platform SMTP
  let host: string | undefined;
  let port = 587;
  let user: string | undefined;
  let pass: string | undefined;
  let displayFrom: string | undefined = fromName;

  const s = await prisma.userSettings.findUnique({
    where: { userId },
    select: { smtpHost: true, smtpPort: true, smtpUser: true, smtpPass: true, smtpFrom: true, businessName: true, senderName: true },
  });
  if (s?.smtpHost && s?.smtpUser && s?.smtpPass) {
    host = s.smtpHost;
    port = s.smtpPort ?? 587;
    user = s.smtpUser;
    pass = openSecret(s.smtpPass) ?? '';
    displayFrom ??= s.smtpFrom ?? s.businessName ?? s.senderName ?? undefined;
  }

  // Platform SMTP fallback
  if (!host || !user || !pass) {
    host = process.env.SMTP_HOST;
    port = Number(process.env.SMTP_PORT ?? 587);
    user = process.env.SMTP_USER;
    pass = process.env.SMTP_PASS;
    displayFrom ??= process.env.SMTP_FROM ?? undefined;
  }

  if (!host || !user || !pass) {
    return NextResponse.json(
      { error: 'No email server configured. Go to Settings → Email to set up your SMTP.' },
      { status: 500 },
    );
  }

  const transporter = nodemailer.createTransport({
    host, port, secure: port === 465, auth: { user, pass },
  });

  // Build auto-signature from effective profile
  const profile = await getEffectiveProfile();
  const sigParts = [
    profile.senderName && profile.businessName
      ? `— ${profile.senderName} | ${profile.businessName}`
      : profile.senderName || profile.businessName || null,
    profile.whatsapp ? `WhatsApp: ${profile.whatsapp}` : null,
    profile.tagline || null,
  ].filter(Boolean);
  const signature = sigParts.length > 0 ? `\n\n${sigParts.join(' | ')}` : '';

  const finalBody = body + signature;
  const finalHtml = finalBody.replace(/\n/g, '<br>');

  try {
    const info = await transporter.sendMail({
      from: displayFrom ? `"${displayFrom}" <${user}>` : user,
      to, subject,
      text: finalBody,
      html: finalHtml,
    });
    return NextResponse.json({ success: true, messageId: info.messageId });
  } catch (err: unknown) {
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Failed to send email' }, { status: 500 });
  }
}
