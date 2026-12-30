/** Telling the owner when something that needs a person has gone wrong. Never throws and never blocks the work it reports on. */
import { sharedRateLimit } from '@/lib/sharedLimit';

const escape = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));

/** Emails ADMIN_EMAILS, at most once every six hours per `key`. Do not put passwords, tokens or message bodies in `lines`. */
export async function alertOps(key: string, subject: string, lines: string[]): Promise<void> {
  console.error(`[ops] ${subject}: ${lines.join(' | ').slice(0, 500)}`);
  try {
    const to = (process.env.ADMIN_EMAILS ?? '').split(',').map((e) => e.trim()).filter(Boolean);
    if (!to.length || !process.env.SMTP_HOST || !process.env.SMTP_USER || !process.env.SMTP_PASS) return;
    if (!(await sharedRateLimit(`ops-alert:${key}`, { maxRequests: 1, windowMs: 6 * 3_600_000 })).ok) return;
    const { createTransporter } = await import('@/lib/email');
    await createTransporter().sendMail({
      from: `"RUNVAX alerts" <${process.env.SMTP_FROM?.match(/<([^>]+)>/)?.[1] ?? process.env.SMTP_USER}>`,
      to: to.join(','), subject: `[RUNVAX] ${subject}`,
      html: `<p>${escape(subject)}</p><ul>${lines.slice(0, 20).map((l) => `<li>${escape(l.slice(0, 300))}</li>`).join('')}</ul>`,
    });
  } catch (e) {
    console.error('[ops] alert not sent:', e instanceof Error ? e.message.slice(0, 160) : 'error');
  }
}
