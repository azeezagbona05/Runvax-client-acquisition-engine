import { createTransporter } from '@/lib/email';
import { getAppName, getAppUrl } from '@/lib/url';

/** Best-effort billing email. Never throws and never blocks money handling: a missing mail setup or a send error is only logged. */
export async function sendBillingMail(to: string | null | undefined, subject: string, html: (ctx: { appName: string; appUrl: string }) => string): Promise<void> {
  if (!to || !(process.env.SMTP_HOST || process.env.RESEND_API_KEY)) return;
  try {
    const appName = getAppName(), appUrl = getAppUrl();
    await createTransporter().sendMail({ from: `"${appName}" <${process.env.SMTP_FROM ?? process.env.SMTP_USER}>`, to, subject, html: html({ appName, appUrl }) });
  } catch (e) {
    console.error('[billing] email failed:', e instanceof Error ? e.message : 'unknown');
  }
}
