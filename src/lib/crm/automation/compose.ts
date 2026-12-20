import { VARS, LIMITS } from './constants';

const RE = /\{\{\s*(\w+)\s*(?:\|([^}]*))?\}\}/g;
export type Vars = Partial<Record<(typeof VARS)[number], string>>;

/** Variable names a template uses that we do not know. Checked when the automation is saved, so a typo can never reach a customer. */
export function unknownVars(text: string): string[] {
  const bad = new Set<string>();
  for (const m of Array.from(text.matchAll(RE))) if (!(VARS as readonly string[]).includes(m[1])) bad.add(m[1]);
  return Array.from(bad);
}

/** Fill {{variables}} (optionally {{name|fallback}}). A value that is missing with no fallback is reported, and the message is not sent. */
export function renderTemplate(text: string, vars: Vars): { text: string; missing: string[] } {
  const missing = new Set<string>();
  const out = text.replace(RE, (_m, name: string, fb?: string) => {
    const v = vars[name as keyof Vars]?.trim();
    if (v) return v;
    if (fb !== undefined && fb.trim()) return fb.trim();
    if (name === 'firstName') return 'there';
    missing.add(name); return '';
  });
  return { text: out, missing: Array.from(missing) };
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
export function buildEmail(body: string, o: { business: string; unsubscribeUrl: string }): { text: string; html: string } {
  const footerText = `\n\n--\nYou are getting this because you contacted ${o.business}. To stop these emails: ${o.unsubscribeUrl}`;
  const paras = body.split(/\n{2,}/).map((p) => `<p style="margin:0 0 14px;line-height:1.55">${esc(p).replace(/\n/g, '<br>')}</p>`).join('');
  const html = `<div style="font-family:system-ui,-apple-system,Segoe UI,sans-serif;font-size:15px;color:#111;max-width:560px">${paras}<hr style="border:none;border-top:1px solid #e5e7eb;margin:22px 0 10px"><p style="font-size:12px;color:#6b7280;margin:0">You are getting this because you contacted ${esc(o.business)}. <a href="${esc(o.unsubscribeUrl)}" style="color:#6b7280">Unsubscribe</a></p></div>`;
  return { text: body + footerText, html };
}

export interface DraftContext { business: string; contactName: string | null; service: string | null; leadSummary: string | null; conversationSummary: string | null; appointmentTime: string | null; staffName: string | null; position: number; total: number; instructions: string; priorSubjects: string[] }

/** An AI-written message. Always goes to a person for approval. The model is given only facts we hold, and is told not to invent prices, times, offers or promises. Returns null when AI is unavailable or the output is unusable. */
export async function draftWithAi(ctx: DraftContext, ownerId: string): Promise<{ subject: string; body: string } | null> {
  try {
    const { hasProvider, generate } = await import('@/lib/ai');
    if (!(hasProvider('openai') || hasProvider('gemini') || hasProvider('groq'))) return null;
    const owner = await (await import('@/lib/prisma')).prisma.user.findUnique({ where: { id: ownerId }, select: { plan: true, isSuspended: true } });
    if (!owner || owner.isSuspended) return null;
    const gate = await (await import('@/lib/usage')).checkAndIncrementAIForUser(ownerId, owner.plan).catch(() => ({ ok: false }));
    if (!gate.ok) return null;
    const facts = [
      ctx.contactName && `Customer name: ${ctx.contactName}`, ctx.service && `Service they asked about: ${ctx.service}`, ctx.leadSummary && `What they wanted: ${ctx.leadSummary}`,
      ctx.conversationSummary && `Summary of their chat: ${ctx.conversationSummary}`, ctx.appointmentTime && `Their appointment: ${ctx.appointmentTime}${ctx.staffName ? ` with ${ctx.staffName}` : ''}`,
    ].filter(Boolean).join('\n');
    const r = await generate({
      json: true, maxTokens: 500, temperature: 0.5, feature: 'crm-followup',
      system: `You write short, warm, plain-text emails for ${ctx.business}, a small business, to a customer who contacted them. Rules: 3 to 6 sentences. No links. No prices, discounts, guarantees, availability or times unless they are in the facts. Never invent anything. Do not use hype or pressure. Do not mention being an AI. Sign off with the business name. Return JSON: {"subject": string, "body": string}.`,
      prompt: `This is message ${ctx.position} of ${ctx.total} in a sequence.${ctx.priorSubjects.length ? ` Earlier subjects: ${ctx.priorSubjects.join(' | ')}.` : ''}\nGoal of this message: ${ctx.instructions}\n\nFacts you may use:\n${facts || '(none)'}`,
    });
    const j = JSON.parse(r.text.replace(/^```json\s*|```$/g, '').trim()) as { subject?: unknown; body?: unknown };
    const clean = (s: unknown, max: number) => (typeof s === 'string' ? s.replace(/https?:\/\/\S+/g, '').replace(/\r\n/g, '\n').trim().slice(0, max) : '');
    const subject = clean(j.subject, LIMITS.subject).replace(/\n/g, ' '), body = clean(j.body, LIMITS.body);
    if (!subject || body.length < 20 || /\{\{/.test(subject + body)) return null;
    return { subject, body };
  } catch { return null; }
}
