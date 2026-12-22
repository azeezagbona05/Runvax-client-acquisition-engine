import { prisma } from '@/lib/prisma';
import { createTransporter } from '@/lib/email';
import { getAppUrl } from '@/lib/url';

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c] as string));
const clean = (s: string | null | undefined) => (s ?? '').replace(/[\r\n]+/g, ' ').slice(0, 300);

/** Tells the organization's owners that a new enquiry arrived, from the platform's mail server. Best effort: the caller ignores a failure and the lead is already in the CRM. */
export async function notifyNewCampaignLead(n: { orgId: string; campaign: string; via?: 'landing page' | 'website form'; name: string | null; email: string | null; phone: string | null; message: string | null; answers?: Array<{ label: string; value: string }> }): Promise<void> {
  const from = process.env.SMTP_FROM || process.env.SMTP_USER;
  if (!from) return;
  const owners = await prisma.membership.findMany({ where: { orgId: n.orgId, role: 'owner', status: 'active' }, select: { user: { select: { email: true } } } });
  const to = owners.map((o) => o.user.email).filter((e): e is string => !!e);
  if (!to.length) return;
  const who = clean(n.name) || clean(n.email) || clean(n.phone) || 'Someone';
  const via = n.via ?? 'landing page';
  const link = `${getAppUrl()}/crm/leads`;
  const rows: Array<[string, string]> = [['Name', clean(n.name)], ['Email', clean(n.email)], ['Phone', clean(n.phone)], ['Message', clean(n.message)], ...(n.answers ?? []).slice(0, 12).map((a): [string, string] => [clean(a.label), clean(a.value)])];
  const subject = `New enquiry from "${clean(n.campaign)}": ${who}`.slice(0, 200).replace(/[\r\n]/g, ' ');
  await createTransporter().sendMail({
    from, to, subject,
    text: `${who} sent an enquiry through your ${via} "${clean(n.campaign)}".\n\n${rows.filter((r) => r[1]).map((r) => `${r[0]}: ${r[1]}`).join('\n')}\n\nSee it in your CRM: ${link}`,
    html: `<p><strong>${esc(who)}</strong> sent an enquiry through your ${via} “${esc(clean(n.campaign))}”.</p><ul>${rows.filter((r) => r[1]).map((r) => `<li>${r[0]}: ${esc(r[1])}</li>`).join('')}</ul><p><a href="${link}">See it in your CRM</a></p>`,
  });
}
