import { describe, expect, it } from 'vitest';
import { buildEligibility } from '@/lib/prospecting/eligibility';
import { EMPTY_GROUP, applyGroup, makeRecord, presetOn, togglePreset } from '@/lib/prospectQuery';
import { getText, groupCounts, setNumber, setText } from '@/lib/prospecting/sidebar';

const preview = { duplicates: 0, optedOut: 0, bounced: 0, invalid: 0, overLimit: 0, wouldAdd: 0 };
const sender = { kind: 'personal' as const, address: 'me@x.com', ready: true };

describe('buildEligibility', () => {
  it('lists every reason someone is left out and counts who can go', () => {
    const e = buildEligibility({ selected: 10, withoutEmail: 2, heldUnverified: 1, checked: 7, preview: { ...preview, duplicates: 1, optedOut: 1, bounced: 1, wouldAdd: 4 }, sender });
    expect(e.eligible).toBe(4);
    expect(e.excluded.map((x) => x.key)).toEqual(['no_email', 'unverified', 'duplicate', 'opted_out', 'bounced']);
    expect(e.blockers).toEqual([]);
  });
  it('blocks when nobody can be added or the chosen mailbox is missing, with no fallback sender', () => {
    const e = buildEligibility({ selected: 3, withoutEmail: 3, heldUnverified: 0, checked: 0, preview, sender: { kind: 'org', address: null, ready: false } });
    expect(e.blockers).toHaveLength(2);
    expect(e.blockers[0]).toMatch(/organization's mailbox/);
  });
});

const rec = (name: string, extra: Partial<{ emails: string[]; verified: boolean }> = {}) => makeRecord({ id: name, name, address: 'Ikeja, Lagos' }, { contact: 'untouched', ...extra });

describe('sidebar rules', () => {
  it('several comma-separated values match any of them, and clearing removes the rule', () => {
    let g = setText(EMPTY_GROUP, 'name', 'acme, zen');
    expect(applyGroup([rec('Acme Ltd'), rec('Zenith'), rec('Other')], g).map((r) => r.b.name)).toEqual(['Acme Ltd', 'Zenith']);
    expect(getText(g, 'name')).toBe('acme, zen');
    g = setText(g, 'name', '');
    expect(g.rules).toHaveLength(0);
  });
  it('counts active filters per group, ignoring half-typed ones', () => {
    let g = setText(EMPTY_GROUP, 'address', 'ikeja');
    g = togglePreset(g, 'verified');
    g = setNumber(g, 'rating', '4');
    const c = groupCounts(g, (id) => presetOn(g, id));
    expect(c).toMatchObject({ location: 1, contact: 1, quality: 1, company: 0 });
  });
  it('the verified toggle only keeps records with a verified email', () => {
    const g = togglePreset(EMPTY_GROUP, 'verified');
    expect(applyGroup([rec('a', { emails: ['a@a.com'], verified: true }), rec('b', { emails: ['b@b.com'] })], g).map((r) => r.b.name)).toEqual(['a']);
  });
});
