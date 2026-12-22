/**
 * The filter sidebar edits the same rule list as the advanced filter (prospectQuery), so there is one engine and one source of truth:
 * a sidebar control is just a way to add, change or remove a rule of a known shape.
 */
import { newRule, ruleActive, type FieldId, type FilterGroup, type Op, type Rule } from '@/lib/prospectQuery';

export type SidebarGroupId = 'company' | 'location' | 'contact' | 'quality';

/** Which rule each sidebar control owns. Text controls take several comma-separated values (any of them matches). */
export const TEXT_CONTROLS: Array<{ group: SidebarGroupId; field: FieldId; label: string; placeholder: string }> = [
  { group: 'company', field: 'name', label: 'Company name', placeholder: 'e.g. Acme, Zenith' },
  { group: 'company', field: 'category', label: 'Industry or keywords', placeholder: 'e.g. dental, clinic' },
  { group: 'location', field: 'address', label: 'Address contains', placeholder: 'e.g. Ikeja, Lekki' },
  { group: 'location', field: 'area', label: 'Found in area', placeholder: 'e.g. Lagos' },
];
export const TOGGLE_CONTROLS: Array<{ group: SidebarGroupId; preset: string; label: string }> = [
  { group: 'contact', preset: 'email-found', label: 'Has email' },
  { group: 'contact', preset: 'verified', label: 'Verified email' },
  { group: 'contact', preset: 'has-phone', label: 'Has phone' },
  { group: 'contact', preset: 'has-site', label: 'Has website' },
  { group: 'contact', preset: 'decision', label: 'Decision-maker found' },
];
export const NUMBER_CONTROLS: Array<{ group: SidebarGroupId; field: FieldId; label: string }> = [
  { group: 'quality', field: 'rating', label: 'Minimum rating' },
  { group: 'quality', field: 'reviews', label: 'Minimum reviews' },
];

const textRule = (g: FilterGroup, field: FieldId) => g.rules.find((r) => r.field === field && r.op === 'contains_any');
const numRule = (g: FilterGroup, field: FieldId) => g.rules.find((r) => r.field === field && r.op === 'gte');

export const getText = (g: FilterGroup, field: FieldId): string => textRule(g, field)?.value ?? '';
export const getNumber = (g: FilterGroup, field: FieldId): string => numRule(g, field)?.value ?? '';

function setRule(g: FilterGroup, find: Rule | undefined, field: FieldId, op: Op, value: string): FilterGroup {
  const v = value.trim() ? value : '';
  if (!v) return { ...g, rules: g.rules.filter((r) => r !== find) };
  if (find) return { ...g, rules: g.rules.map((r) => (r === find ? { ...r, value } : r)) };
  return { ...g, rules: [...g.rules, newRule({ field, op, value })] };
}
export const setText = (g: FilterGroup, field: FieldId, value: string): FilterGroup => setRule(g, textRule(g, field), field, 'contains_any', value);
export const setNumber = (g: FilterGroup, field: FieldId, value: string): FilterGroup => setRule(g, numRule(g, field), field, 'gte', value);

/** Filters switched on in each group, for the badge on its heading. Rules still being typed do not count. */
export function groupCounts(g: FilterGroup, presetOn: (id: string) => boolean): Record<SidebarGroupId, number> {
  const out: Record<SidebarGroupId, number> = { company: 0, location: 0, contact: 0, quality: 0 };
  for (const c of TEXT_CONTROLS) { const r = textRule(g, c.field); if (r && ruleActive(r)) out[c.group]++; }
  for (const c of NUMBER_CONTROLS) { const r = numRule(g, c.field); if (r && ruleActive(r)) out[c.group]++; }
  for (const c of TOGGLE_CONTROLS) if (presetOn(c.preset)) out[c.group]++;
  return out;
}
