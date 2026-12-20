/**
 * How an organization adapts the CRM to its business: business type and wording, the names of lead statuses and sources,
 * the phone country code, who new enquiries go to, tags, and a suggested starting set of fields and pipeline stages.
 * Renaming changes words only: the underlying statuses and sources, and the rules that depend on them, stay the same.
 */
import { prisma } from '@/lib/prisma';
import { atLeast } from '@/lib/org/roles';
import { BUSINESS_TYPES, isBusinessType, termsFor, type Terms } from '../metrics/terms';
import { type Actor, CrmError } from './service';
import { cleanTags, cleanText, fieldKey, LEAD_SOURCES, LEAD_STATUSES, OPEN_LEAD_STATUSES } from './normalize';
import { createField } from './queries';
import { listPipelines } from './pipeline';

export type AssignMode = 'off' | 'person' | 'round_robin';
export interface Assignment { mode: AssignMode; members: string[] }
export interface Labels { status: Record<string, string>; source: Record<string, string> }
interface Capabilities { defaultCountryCode?: string; labels?: Partial<Labels>; assignment?: Partial<Assignment> }

const manage = (a: Actor) => { if (!atLeast(a.role, 'manager')) throw new CrmError(403, 'Only managers and above can change CRM settings.'); };
const profileOf = (orgId: string) => prisma.crmProfile.findUnique({ where: { orgId } });
const caps = (p: { capabilities: unknown } | null) => ((p?.capabilities ?? {}) as Capabilities);

export async function getSetup(a: Actor) {
  const p = await profileOf(a.orgId), c = caps(p);
  return {
    role: a.role, canManage: atLeast(a.role, 'manager'), canAdmin: atLeast(a.role, 'admin'),
    businessType: p?.businessType ?? 'general', businessTypes: Object.entries(BUSINESS_TYPES).map(([id, v]) => ({ id, label: v.label })),
    terms: termsFor(p?.businessType, p?.terminology), wording: (p?.terminology ?? {}) as Partial<Terms>,
    defaultCountryCode: c.defaultCountryCode ?? '234',
    labels: { status: c.labels?.status ?? {}, source: c.labels?.source ?? {} },
    assignment: { mode: c.assignment?.mode ?? 'off', members: c.assignment?.members ?? [] } as Assignment,
    suggested: await suggestions(a.orgId, p?.businessType ?? 'general'),
  };
}

const renames = (v: unknown, keys: readonly string[]) => Object.fromEntries(Object.entries((v ?? {}) as Record<string, unknown>).map(([k, x]) => [k, cleanText(x, 30)] as const).filter((e): e is readonly [string, string] => keys.includes(e[0]) && !!e[1]));
const assignable = async (orgId: string, ids: string[]) => {
  const rows = ids.length ? await prisma.membership.findMany({ where: { orgId, userId: { in: ids }, status: 'active', role: { not: 'viewer' } }, select: { userId: true } }) : [];
  const ok = new Set(rows.map((r) => r.userId));
  return ids.filter((id) => ok.has(id));
};

export async function saveSetup(a: Actor, patch: { businessType?: unknown; wording?: unknown; defaultCountryCode?: unknown; labels?: unknown; assignment?: unknown }) {
  manage(a);
  if (patch.businessType !== undefined && !isBusinessType(patch.businessType)) throw new CrmError(400, 'Unknown business type.');
  const cur = await profileOf(a.orgId), c: Capabilities = { ...caps(cur) };
  if (patch.defaultCountryCode !== undefined) {
    const code = String(patch.defaultCountryCode).replace(/^\+/, '').trim();
    if (!/^\d{1,3}$/.test(code)) throw new CrmError(400, 'A country code is one to three digits, for example 44.');
    c.defaultCountryCode = code;
  }
  if (patch.labels !== undefined) { const l = (patch.labels ?? {}) as Partial<Labels>; c.labels = { status: renames(l.status, LEAD_STATUSES), source: renames(l.source, LEAD_SOURCES) }; }
  if (patch.assignment !== undefined) {
    const x = (patch.assignment ?? {}) as Partial<Assignment>;
    const mode: AssignMode = x.mode === 'person' || x.mode === 'round_robin' ? x.mode : 'off';
    const members = await assignable(a.orgId, Array.isArray(x.members) ? Array.from(new Set(x.members.map(String))).slice(0, 50) : []);
    if (mode !== 'off' && !members.length) throw new CrmError(400, 'Choose at least one person who can work on enquiries.');
    c.assignment = { mode, members: mode === 'person' ? members.slice(0, 1) : members };
  }
  let terminology: Record<string, string> | undefined;
  if (patch.wording !== undefined) {
    const w = (patch.wording ?? {}) as Record<string, unknown>;
    terminology = Object.fromEntries((['customer', 'customers', 'appointment', 'appointments'] as const).map((k) => [k, cleanText(w[k], 30) ?? '']).filter(([, v]) => v));
  }
  const data = { capabilities: c as object, ...(patch.businessType !== undefined ? { businessType: patch.businessType as string } : {}), ...(terminology ? { terminology } : {}) };
  await prisma.crmProfile.upsert({ where: { orgId: a.orgId }, create: { orgId: a.orgId, ...data }, update: data });
  return getSetup(a);
}

/** Who a new enquiry goes to under the organization's rule, or null when the rule is off or nobody on it can work any more. */
export async function nextAssignee(orgId: string): Promise<string | null> {
  const rule = caps(await profileOf(orgId)).assignment;
  if (!rule?.mode || rule.mode === 'off') return null;
  const members = await assignable(orgId, rule.members ?? []);
  if (members.length <= 1 || rule.mode === 'person') return members[0] ?? null;
  // The person with the fewest open enquiries; ties go in list order.
  const load = await prisma.crmLead.groupBy({ by: ['assigneeId'], where: { orgId, deletedAt: null, assigneeId: { in: members }, status: { in: [...OPEN_LEAD_STATUSES] } }, _count: { _all: true } });
  const n = new Map(load.map((g) => [g.assigneeId, g._count._all]));
  return members.reduce((best, m) => ((n.get(m) ?? 0) < (n.get(best) ?? 0) ? m : best));
}

// ── Tags ─────────────────────────────────────────────────────────────────────────────────────────────────────────────

const tagged = async (orgId: string) => (await prisma.crmContact.findMany({ where: { orgId, mergedIntoId: null }, select: { id: true, tags: true } })).filter((c) => Array.isArray(c.tags) && (c.tags as unknown[]).length) as { id: string; tags: string[] }[];

export async function listTags(a: Actor) {
  manage(a);
  const n = new Map<string, number>();
  for (const c of await tagged(a.orgId)) for (const t of c.tags) n.set(t, (n.get(t) ?? 0) + 1);
  return Array.from(n, ([tag, count]) => ({ tag, count })).sort((x, y) => x.tag.localeCompare(y.tag));
}

/** Rename a tag on every contact that has it (into an existing one merges them), or remove it when `to` is null. */
export async function changeTag(a: Actor, tag: unknown, to: unknown) {
  manage(a);
  const from = cleanTags([tag])[0], next = to === null ? null : cleanTags([to])[0];
  if (!from || next === undefined) throw new CrmError(400, 'Give the tag a name.');
  const rows = (await tagged(a.orgId)).filter((c) => c.tags.includes(from));
  if (!rows.length) throw new CrmError(404, 'No contact has that tag.');
  for (const c of rows) await prisma.crmContact.update({ where: { id: c.id }, data: { tags: cleanTags(c.tags.flatMap((t) => (t !== from ? [t] : next ? [next] : []))) } });
  return { updated: rows.length };
}

// ── Suggested starting set for a kind of business ────────────────────────────────────────────────────────────────────

type Field = { entity: 'contact' | 'lead'; label: string; type: string; options?: string[] };
type Stage = [string, 'open' | 'won' | 'lost'];
const choice = (label: string, options: string[]): Field => ({ entity: 'contact', label, type: 'select', options });
const field = (label: string, type = 'text', entity: Field['entity'] = 'contact'): Field => ({ entity, label, type });
const stages = (open: string[], won: string, lost: string): Stage[] => [...open.map((s): Stage => [s, 'open']), [won, 'won'], [lost, 'lost']];
export const PRESETS: Record<string, { fields: Field[]; pipeline?: { name: string; stages: Stage[] } }> = {
  general: { fields: [choice('Contact type', ['Customer', 'Supplier', 'Partner', 'Other'])] },
  healthcare: { fields: [field('Date of birth', 'date'), field('Preferred practitioner'), field('Insurance provider')], pipeline: { name: 'Treatment plans', stages: stages(['New', 'Consultation booked', 'Treatment proposed'], 'Accepted', 'Declined') } },
  beauty: { fields: [field('Birthday', 'date'), field('Preferred staff member'), choice('Contact type', ['New', 'Regular', 'Member'])], pipeline: { name: 'Packages and memberships', stages: stages(['New', 'First visit', 'Package offered'], 'Joined', 'Not now') } },
  hospitality: { fields: [field('Dietary needs'), field('Occasion', 'text', 'lead'), choice('Guest type', ['Individual', 'Corporate', 'Event organiser'])], pipeline: { name: 'Events and group bookings', stages: stages(['Enquiry', 'Quote sent', 'Deposit requested'], 'Confirmed', 'Cancelled') } },
  real_estate: { fields: [choice('Contact type', ['Buyer', 'Tenant', 'Landlord', 'Seller']), field('Preferred area'), field('Budget', 'number', 'lead')], pipeline: { name: 'Property deals', stages: stages(['New', 'Viewing booked', 'Offer made', 'Legal checks'], 'Completed', 'Fell through') } },
  professional: { fields: [choice('Contact type', ['Prospect', 'Client', 'Partner', 'Supplier'])], pipeline: { name: 'Proposals', stages: stages(['New', 'Consultation', 'Proposal sent', 'Negotiation'], 'Won', 'Lost') } },
  education: { fields: [choice('Contact type', ['Student', 'Parent', 'Sponsor']), field('Course of interest', 'text', 'lead')], pipeline: { name: 'Admissions', stages: stages(['Enquiry', 'Visit or trial', 'Application', 'Offer made'], 'Enrolled', 'Declined') } },
};

/** What the suggestion would add that is not there yet. */
async function suggestions(orgId: string, businessType: string) {
  const preset = PRESETS[businessType] ?? PRESETS.general;
  const [fields, pipeline] = await Promise.all([
    prisma.crmCustomField.findMany({ where: { orgId }, select: { entity: true, key: true } }),
    preset.pipeline ? prisma.crmPipeline.findFirst({ where: { orgId, name: preset.pipeline.name }, select: { id: true } }) : null,
  ]);
  const have = new Set(fields.map((f) => `${f.entity}:${f.key}`));
  return { fields: preset.fields.filter((f) => !have.has(`${f.entity}:${fieldKey(f.label)}`)), pipeline: preset.pipeline && !pipeline ? { name: preset.pipeline.name, stages: preset.pipeline.stages.map(([n]) => n) } : null };
}

/** Adds what is missing. Nothing already there is changed or removed. */
export async function applySuggested(a: Actor) {
  if (!atLeast(a.role, 'admin')) throw new CrmError(403, 'Only admins can add the suggested setup.');
  const type = (await profileOf(a.orgId))?.businessType ?? 'general';
  const missing = await suggestions(a.orgId, type);
  for (const f of missing.fields) await createField(a, f);
  if (missing.pipeline) {
    const existing = await listPipelines(a);
    const preset = PRESETS[type].pipeline!;
    await prisma.crmPipeline.create({ data: { orgId: a.orgId, name: preset.name, currency: existing[0].currency, position: existing.length, stages: { create: preset.stages.map(([name, kind], position) => ({ orgId: a.orgId, name, kind, position })) } } });
  }
  return { fields: missing.fields.length, pipeline: missing.pipeline?.name ?? null };
}
