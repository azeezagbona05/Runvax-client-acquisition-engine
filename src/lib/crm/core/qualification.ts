/**
 * Qualifying answers and what they suggest. An answer is kept only when the words are the customer's own. The suggestion follows fixed rules and names
 * its evidence; hot, warm or cold is only ever set by a person.
 */
import { prisma } from '@/lib/prisma';

export interface Answer { q: string; a: string; at: number }
export const answersIn = (v: unknown): Answer[] => (Array.isArray(v) ? (v as Answer[]).filter((x) => x && typeof x.q === 'string' && typeof x.a === 'string') : []);
/** The latest answer to each question. */
export function mergeAnswers(before: unknown, add: Answer[]): Answer[] {
  const by = new Map(answersIn(before).map((x) => [x.q, x]));
  for (const x of add) by.set(x.q, x);
  return Array.from(by.values()).slice(-20);
}

const WORD = new RegExp('[\\p{L}\\p{N}]+', 'gu');
const words = (s: string): string[] => s.toLowerCase().match(WORD) ?? [];
/** Every word of the answer was written by the customer. */
export function saidBy(texts: string[], answer: string): boolean {
  const said = new Set(texts.flatMap(words)), w = words(answer);
  return w.length > 0 && w.every((x) => said.has(x));
}

/** Answers the assistant picked out, checked against what the customer wrote. */
export function checkedAnswers(raw: unknown, questions: string[], texts: string[], at = Date.now()): Answer[] {
  if (!Array.isArray(raw)) return [];
  return raw.slice(0, 10).flatMap((x) => {
    const q = questions[Number((x as { q?: unknown })?.q) - 1];
    const a = String((x as { a?: unknown })?.a ?? '').replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim().slice(0, 300);
    return q && a && saidBy(texts, a) ? [{ q, a, at }] : [];
  });
}
/** Without the AI: the assistant's last message asked one of the questions, so this message is taken as its answer unless it is a question itself. */
export function plainAnswer(questions: string[], lastAsked: string | undefined, text: string, at = Date.now()): Answer[] {
  const q = lastAsked ? questions.find((x) => x && lastAsked.toLowerCase().includes(x.toLowerCase())) : undefined;
  return q && text.trim() && !text.trim().endsWith('?') ? [{ q, a: text.trim().slice(0, 300), at }] : [];
}

/** Adds a chat's answers to the enquiry it belongs to. Old answers are not carried into a new enquiry made much later in the same chat. */
export async function keepAnswers(orgId: string, leadId: string, answers: Answer[]) {
  if (!answers.length) return;
  const l = await prisma.crmLead.findFirst({ where: { id: leadId, orgId }, select: { answers: true, createdAt: true } });
  const add = l ? answers.filter((x) => x.at >= l.createdAt.getTime() - 86_400_000) : [];
  const next = mergeAnswers(l?.answers, add);
  if (add.length && JSON.stringify(next) !== JSON.stringify(answersIn(l!.answers))) await prisma.crmLead.update({ where: { id: leadId }, data: { answers: next as unknown as object } });
}

export interface FitSuggestion { value: 'hot' | 'warm'; reason: string }
type LeadBits = { id: string; contactId: string; status: string; qualification: string; answers: unknown; createdAt: Date };
/** For enquiries nobody has judged yet. Nothing is suggested when the records do not support it. */
export async function suggestFit(orgId: string, leads: LeadBits[]): Promise<Record<string, FitSuggestion>> {
  const open = leads.filter((l) => l.qualification === 'unknown' && ['new', 'contacted', 'qualified'].includes(l.status));
  if (!open.length) return {};
  const [appts, reachable] = await Promise.all([
    prisma.crmAppointment.findMany({ where: { orgId, contactId: { in: open.map((l) => l.contactId) }, status: { in: ['requested', 'pending_confirmation', 'confirmed', 'completed'] } }, select: { contactId: true, createdAt: true, serviceName: true, status: true } }),
    prisma.crmContact.findMany({ where: { orgId, id: { in: open.map((l) => l.contactId) }, OR: [{ emailNorm: { not: null } }, { phoneNorm: { not: null } }] }, select: { id: true } }),
  ]);
  const out: Record<string, FitSuggestion> = {};
  for (const l of open) {
    const appt = appts.find((x) => x.contactId === l.contactId && x.createdAt.getTime() >= l.createdAt.getTime() - 86_400_000);
    const n = answersIn(l.answers).length;
    if (appt) out[l.id] = { value: 'hot', reason: `They ${appt.status === 'requested' ? 'asked for' : 'booked'} ${appt.serviceName ?? 'an appointment'}.` };
    else if (n && reachable.some((c) => c.id === l.contactId)) out[l.id] = { value: 'warm', reason: `They answered ${n} qualifying question${n === 1 ? '' : 's'} and left contact details.` };
  }
  return out;
}
