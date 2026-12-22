import { NextResponse } from 'next/server';
import { isPublicMailHost, openSecret } from '@/lib/integrations/crypto';
import { getServerSession } from 'next-auth';
import nodemailer from 'nodemailer';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';

export const dynamic = 'force-dynamic';

export async function POST() {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const settings = await prisma.userSettings.findUnique({
    where: { userId: session.user.id },
  });

  // Only the person's OWN complete settings. Never fill a gap from the platform's SMTP_* values: the server is chosen by the person,
  // so that would send the platform's password to whatever host they typed.
  const host = settings?.smtpHost;
  const port = settings?.smtpPort ?? 587;
  const user = settings?.smtpUser;
  const pass = openSecret(settings?.smtpPass);
  const senderName = settings?.businessName ?? settings?.senderName ?? settings?.smtpFrom ?? 'AI Prospect Finder';
  const toEmail = session.user.email!;

  if (!host || !user || !pass) {
    return NextResponse.json({ error: 'Save your SMTP server, login and password first.' }, { status: 400 });
  }
  if (!isPublicMailHost(host)) {
    return NextResponse.json({ error: 'That mail server address is not allowed. Use your provider\'s public SMTP address.' }, { status: 400 });
  }

  try {
    const transporter = nodemailer.createTransport({
      host, port, secure: port === 465, auth: { user, pass },
    });

    await transporter.verify();

    await transporter.sendMail({
      from: `"${senderName}" <${user}>`,
      to: toEmail,
      subject: `SMTP test — ${senderName}`,
      text: `Your email settings are working. Outreach emails will be sent from "${senderName}" <${user}>.`,
      html: `<p>Your email settings are working correctly.</p><p>Outreach emails will be sent from <strong>"${senderName}" &lt;${user}&gt;</strong>.</p>`,
    });

    return NextResponse.json({ ok: true, sentTo: toEmail });
  } catch (err: unknown) {
    return NextResponse.json({
      error: err instanceof Error ? err.message : 'Connection failed',
    }, { status: 500 });
  }
}
