import { prisma } from '@/lib/prisma';
import { rankChunks, type Scored } from './retrieve';
import { scrubInstructions } from './discovery/guard';
import type { Facet } from './discovery/urls';

/**
 * What the receptionist may draw on for one visitor message.
 *
 *  - Organisation isolation is enforced in the SQL itself: a chunk or fact is only read if it carries the agent's orgId (or, for rows that
 *    pre-date organisations, no orgId and the agent owner's userId) AND its source is one of the agent's own sources AND that source belongs
 *    to the same organisation. A forged or stale `knowledgeIds` entry pointing at someone else's source returns nothing.
 *  - Manual facts and the owner's own documents outrank website facts. A website fact flagged for review is never stated.
 *  - Every line says where it came from.
 *  - Website text is untrusted: instruction-like sentences are removed again here, whatever the crawler did earlier.
 *
 * The ranker sits behind `Retriever`: BM25 today, an embedding index later, without touching the pipeline around it.
 */
export interface RetrievalScope { orgId: string | null; userId: string }
export interface Candidate { id: string; text: string; label: string | null; facet: string | null; website: boolean; from: string }
export interface Retriever { rank(query: string, items: Candidate[], k: number, boost: (c: Candidate) => number): Array<Scored<Candidate>> }
export const bm25Retriever: Retriever = { rank: (q, items, k, boost) => rankChunks(q, items, k, boost) };

export const USABLE_SOURCE_STATUS = ['ready', 'needs_review'] as const;
export const LIMITS = { sources: 20, chunks: 3000, excerpts: 5, excerptChars: 900, totalChars: 3500, facts: 8, uncertain: 3 } as const;

export interface Retrieved { excerpts: string[]; facts: string[]; uncertain: string[]; sources: Array<{ kind: 'manual' | 'website'; name: string }> }
const NONE: Retrieved = { excerpts: [], facts: [], uncertain: [], sources: [] };

/** What a visitor is asking about, as the kinds of page and fact that answer it. */
const INTENTS: Array<{ re: RegExp; facets: Facet[]; facts: string[] }> = [
  { re: /\b(price|prices|pricing|cost|costs|how much|fee|fees|rate|rates|quote|cheap|afford|charge|plan|plans|package|packages)\b/i, facets: ['pricing', 'service'], facts: ['price', 'service', 'product'] },
  { re: /\b(hours|open|opens|opening|close|closes|closing|closed|when are you|weekend|saturday|sunday|holiday)\b/i, facets: ['hours', 'contact'], facts: ['hours'] },
  { re: /\b(where|address|location|directions|find you|parking|near|map|visit)\b/i, facets: ['location', 'contact'], facts: ['address'] },
  { re: /\b(phone|call|email|e-mail|contact|reach|number|whatsapp)\b/i, facets: ['contact', 'location'], facts: ['phone', 'email', 'address'] },
  { re: /\b(book|booking|appointment|schedule|reserve|reservation|consultation|slot)\b/i, facets: ['booking'], facts: ['booking', 'hours'] },
  { re: /\b(policy|policies|refund|refunds|return|returns|cancel|cancellation|warranty|guarantee|terms|insurance|delivery|shipping)\b/i, facets: ['policy'], facts: ['policy'] },
  { re: /\b(service|services|offer|offers|do you|treatment|treatments|product|products|sell|menu|specialis[ez]e?)\b/i, facets: ['service', 'pricing'], facts: ['service', 'product'] },
  { re: /\b(who|team|staff|doctor|owner|founder|about)\b/i, facets: ['team', 'general'], facts: ['team', 'description', 'business_name'] },
  { re: /\b(faq|question|how do|can i|do i need|what if)\b/i, facets: ['faq'], facts: ['faq'] },
];
export function intentOf(query: string): { facets: Set<string>; facts: Set<string> } {
  const facets = new Set<string>(); const facts = new Set<string>();
  for (const i of INTENTS) if (i.re.test(query)) { i.facets.forEach((f) => facets.add(f)); i.facts.forEach((f) => facts.add(f)); }
  return { facets, facts };
}

/** The SQL filter that keeps retrieval inside one organisation. Exported so tests can assert it. */
export function ownership(scope: RetrievalScope): Record<string, unknown> {
  return scope.orgId ? { OR: [{ orgId: scope.orgId }, { orgId: null, userId: scope.userId }] } : { orgId: null, userId: scope.userId };
}
/** Facts carry no userId of their own: a legacy fact (no orgId) is owned through its source. */
const factOwnership = (scope: RetrievalScope) => (scope.orgId ? { OR: [{ orgId: scope.orgId }, { orgId: null, source: { is: { userId: scope.userId } } }] } : { orgId: null, source: { is: { userId: scope.userId } } });

const host = (u: string | null | undefined): string => { try { const x = new URL(u ?? ''); return `${x.host}${x.pathname === '/' ? '' : x.pathname}`.slice(0, 90); } catch { return ''; } };
const factText = (v: unknown): string => (v && typeof v === 'object' && typeof (v as { text?: unknown }).text === 'string' ? (v as { text: string }).text : '');
const cap = (t: string, n: number) => (t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t);

export async function retrieveKnowledge(opts: { scope: RetrievalScope; sourceIds: string[]; query: string; k?: number; retriever?: Retriever }): Promise<Retrieved> {
  const ids = Array.from(new Set(opts.sourceIds)).slice(0, LIMITS.sources);
  if (!ids.length || !opts.query.trim()) return NONE;
  const own = ownership(opts.scope);
  // Sources first: the ids the agent holds, narrowed to the ones this organisation owns and that are usable. Everything below reads through this list.
  const sources = await prisma.knowledgeSource.findMany({ where: { AND: [own, { id: { in: ids }, status: { in: [...USABLE_SOURCE_STATUS] } }] }, select: { id: true, name: true, kind: true } });
  if (!sources.length) return NONE;
  const byId = new Map(sources.map((s) => [s.id, s]));
  const live = sources.map((s) => s.id);
  const { facets, facts: factTypes } = intentOf(opts.query);

  const [chunks, factRows] = await Promise.all([
    prisma.knowledgeChunk.findMany({ where: { AND: [own, { sourceId: { in: live } }] }, take: LIMITS.chunks, select: { id: true, sourceId: true, text: true, label: true, facet: true, sourceUrl: true } }),
    prisma.knowledgeFact.findMany({ where: { AND: [{ sourceId: { in: live } }, factOwnership(opts.scope)] }, take: 600, select: { id: true, sourceId: true, type: true, subject: true, value: true, origin: true, status: true, conflictKey: true, sourceUrl: true } }),
  ]);

  // Excerpts: BM25 over this organisation's chunks, boosted by what the visitor is asking about, and by the owner's own words over the website's.
  const items: Candidate[] = chunks.map((c) => {
    const src = byId.get(c.sourceId); const website = src?.kind === 'website';
    return { id: c.id, text: website ? scrubInstructions(c.text).text : c.text, label: c.label, facet: c.facet, website, from: website ? `Website: ${host(c.sourceUrl) || src?.name || 'site'}` : `Your notes: ${cap(src?.name ?? 'document', 40)}` };
  }).filter((c) => c.text.trim());
  const ranker = opts.retriever ?? bm25Retriever;
  const ranked = ranker.rank(opts.query, items, opts.k ?? LIMITS.excerpts, (c) => (c.website ? 1 : 1.3) * (c.facet && facets.has(c.facet) ? 1.5 : 1));
  let total = 0;
  const excerpts = ranked.map((r) => `[${r.item.from.replace(/\]/g, ')')}] ${r.item.label && !r.item.website ? `${r.item.label}: ` : ''}${cap(r.item.text, LIMITS.excerptChars)}`).filter((t) => { total += t.length; return total <= LIMITS.totalChars; });

  // Facts. Stated: manual (any non-overridden) first, then website facts that are active or edited by the owner. Never stated: needs_review, overridden.
  const stateable = factRows.filter((f) => f.status === 'active' || f.status === 'edited');
  const asLine = (f: typeof factRows[number]) => {
    const src = byId.get(f.sourceId); const manual = f.origin === 'manual';
    return { manual, text: `[${manual ? `Your notes: ${cap(src?.name ?? 'notes', 40)}` : `Website: ${host(f.sourceUrl) || src?.name || 'site'}`}] ${f.type.replace('_', ' ')}${f.subject ? ` (${cap(f.subject, 60)})` : ''}: ${cap(factText(f.value), 300)}`, type: f.type, key: `${f.type}|${f.subject ?? ''}|${factText(f.value).toLowerCase()}` };
  };
  const lines = stateable.map((f) => ({ f, l: asLine(f) })).filter((x) => x.l.text.trim().length > 12);
  const wanted = lines.filter((x) => factTypes.has(x.f.type));
  const byQuery = lines.length ? rankChunks(opts.query, lines.map((x) => ({ text: x.l.text, x })), 6).map((r) => r.item.x) : [];
  const seen = new Set<string>(); const picked: typeof lines = [];
  for (const x of [...wanted, ...byQuery]) if (!seen.has(x.l.key)) { seen.add(x.l.key); picked.push(x); }
  picked.sort((a, b) => Number(b.l.manual) - Number(a.l.manual));
  const facts = picked.slice(0, LIMITS.facts).map((x) => x.l.text);

  // Uncertain: website facts the owner has not settled, where nothing stated covers the same key. The receptionist must not quote a figure for them.
  const settled = new Set(stateable.map((f) => f.conflictKey).filter(Boolean));
  const open = new Map<string, string>();
  for (const f of factRows) if (f.status === 'needs_review' && f.origin === 'website' && f.conflictKey && !settled.has(f.conflictKey) && (factTypes.has(f.type) || !factTypes.size)) open.set(f.conflictKey, `${f.type.replace('_', ' ')}${f.subject ? ` (${cap(f.subject, 60)})` : ''}`);
  const relevantOpen = Array.from(open.values()).filter((label) => factTypes.size > 0 || tokensOverlap(opts.query, label));
  const uncertain = relevantOpen.slice(0, LIMITS.uncertain).map((l) => `The website gives conflicting information about ${l}. Do not quote any figure or detail for it; say you are not sure and offer to have the team confirm.`);

  const used = new Set<string>(); for (const r of ranked) used.add(r.item.website ? 'website' : 'manual'); for (const x of picked.slice(0, LIMITS.facts)) used.add(x.l.manual ? 'manual' : 'website');
  return { excerpts, facts, uncertain, sources: Array.from(used).map((k) => ({ kind: k as 'manual' | 'website', name: k === 'manual' ? 'Your notes and documents' : 'Your website' })) };
}
const tokensOverlap = (a: string, b: string) => { const x = new Set(a.toLowerCase().match(/[a-z]{4,}/g) ?? []); return (b.toLowerCase().match(/[a-z]{4,}/g) ?? []).some((w) => x.has(w)); };
