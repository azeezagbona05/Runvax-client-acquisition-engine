import { describe, it, expect } from 'vitest';
import { normEmail, normPhone, domainOf, cleanTags, validateCustom, csvCell, toCsv, parseCsv, fieldKey } from '@/lib/crm/core/normalize';

describe('identity keys', () => {
  it('normalises email and rejects junk', () => {
    expect(normEmail('  Jane@Clinic.COM ')).toBe('jane@clinic.com');
    expect(normEmail('not an email')).toBeNull();
    expect(normEmail('a@b')).toBeNull();
    expect(normEmail(42)).toBeNull();
  });
  it('turns the same number written four ways into one key', () => {
    const k = '2348031234567';
    for (const v of ['0803 123 4567', '+234 803 123 4567', '803-123-4567', '00234 803 123 4567']) expect(normPhone(v)).toBe(k);
  });
  it('uses the organization default country for local numbers and keeps explicit + numbers', () => {
    expect(normPhone('07911 123456', '44')).toBe('447911123456');
    expect(normPhone('+1 415 555 0100', '44')).toBe('14155550100');
  });
  it('rejects numbers that cannot be real', () => {
    expect(normPhone('123')).toBeNull();
    expect(normPhone('abc')).toBeNull();
    expect(normPhone('+1234567890123456789')).toBeNull();
  });
  it('extracts a company domain', () => {
    expect(domainOf('https://www.Acme.co.uk/about?x=1')).toBe('acme.co.uk');
    expect(domainOf('acme.com')).toBe('acme.com');
    expect(domainOf('nonsense')).toBeNull();
    expect(domainOf('javascript:alert(1)')).toBeNull();
  });
  it('cleans tags', () => {
    expect(cleanTags('VIP, new patient;VIP')).toEqual(['vip', 'new-patient']);
    expect(cleanTags(['a', 5, ' b '])).toEqual(['a', 'b']);
  });
});

describe('custom fields', () => {
  const defs = [
    { key: 'budget', label: 'Budget', type: 'number' }, { key: 'plan', label: 'Plan', type: 'select', options: ['basic', 'pro'] },
    { key: 'since', label: 'Since', type: 'date' }, { key: 'vip', label: 'VIP', type: 'boolean' }, { key: 'ref', label: 'Ref', type: 'text', required: true },
  ];
  it('coerces valid values and drops unknown keys', () => {
    const r = validateCustom(defs, { budget: '1500', plan: 'pro', since: '2026-03-04', vip: 'yes', ref: 'x', evil: '<script>' });
    expect(r.errors).toEqual([]);
    expect(r.value).toEqual({ budget: 1500, plan: 'pro', since: '2026-03-04', vip: true, ref: 'x' });
  });
  it('reports bad values and missing required fields only when asked', () => {
    expect(validateCustom(defs, { budget: 'lots', plan: 'gold', since: 'soon' }).errors).toHaveLength(3);
    expect(validateCustom(defs, {}, { requireAll: true }).errors).toEqual(['Ref is required']);
    expect(validateCustom(defs, {}).errors).toEqual([]);
  });
  it('makes a key from a label', () => expect(fieldKey('Preferred  Dentist!')).toBe('preferred_dentist'));
});

describe('csv', () => {
  it('neutralises spreadsheet formulas and quotes properly', () => {
    expect(csvCell('=HYPERLINK("x")')).toBe(`"'=HYPERLINK(""x"")"`);
    expect(csvCell('+1555')).toBe("'+1555");
    expect(csvCell('a,b')).toBe('"a,b"');
    expect(csvCell(null)).toBe('');
  });
  it('round-trips through the parser, including quotes and newlines', () => {
    const rows = [['name', 'note'], ['Ann "A" Lee', 'line1\nline2, more'], ['Bo', '']];
    expect(parseCsv(toCsv(rows[0], rows.slice(1)))).toEqual(rows);
  });
  it('handles BOM, CRLF and blank lines', () => expect(parseCsv('﻿a,b\r\n\r\n1,2\r\n')).toEqual([['a', 'b'], ['1', '2']]));
});
