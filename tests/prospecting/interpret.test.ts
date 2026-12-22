import { describe, expect, it } from 'vitest';
import { validateInterpretation } from '@/lib/prospecting/interpret';
import { bucketsFor, activeCount } from '@/lib/prospecting/capabilities';

describe('validateInterpretation', () => {
  it('keeps supported people filters and maps an employee range to size groups', () => {
    const r = validateInterpretation({ mode: 'people', industry: 'Real Estate Agencies', location: { locality: 'Lagos', type: 'state' }, employeesMin: 10, employeesMax: 200, levels: ['c_level', 'bogus'], jobTitles: ['Managing Director'], unsupported: [{ ask: 'verified emails', reason: 'checked after reveal' }] });
    expect(r.mode).toBe('people');
    expect(r.filters.industry).toBe('Real Estate Agencies');
    expect(r.filters.sizes).toEqual(['1-10', '11-50', '51-200']);
    expect(r.filters.levels).toEqual(['c_level']);
    expect(r.unsupported.map((u) => u.ask)).toContain('verified emails');
    expect(activeCount(r.filters)).toBe(5);
  });
  it('never invents an industry: unknown ones become an unsupported note', () => {
    const r = validateInterpretation({ mode: 'people', industry: 'space tourism' });
    expect(r.filters.industry).toBeUndefined();
    expect(r.unsupported[0].ask).toMatch(/space tourism/);
  });
  it('rejects people-only filters in companies mode instead of dropping them silently', () => {
    const r = validateInterpretation({ mode: 'companies', levels: ['c_level'], jobTitles: ['CEO'], employeesMin: 5 });
    expect(r.filters).toEqual({});
    expect(r.unsupported.length).toBe(3);
  });
  it('survives garbage', () => {
    expect(validateInterpretation(null).filters).toEqual({});
    expect(bucketsFor(undefined, undefined).length).toBeGreaterThan(0);
  });
});
