import { describe, it, expect } from 'vitest';
import { mentioned, saysYes } from '@/lib/crm/scheduling/receptionist';
import { slugify, validBookingSlug } from '@/lib/crm/scheduling/bookingPage';
import { manageToken, openToken } from '@/lib/crm/scheduling/manage';

process.env.NEXTAUTH_SECRET ??= 'test-secret';
const S = ['Check-up', 'Root canal', 'Teeth whitening', 'Braces fitting', 'Crème facial'].map((name) => ({ name }));
const names = (recent: { r: string; t: string }[]) => mentioned(S, recent).map((s) => s.name);

describe('which service is being talked about', () => {
  it('finds it in ordinary words, and puts the latest request first', () => {
    expect(names([{ r: 'v', t: 'how much is a ROOT CANAL?' }])).toEqual(['Root canal']);
    expect(names([{ r: 'v', t: 'a root canal' }, { r: 'v', t: 'actually whitening' }])).toEqual(['Teeth whitening', 'Root canal']);
    expect(names([{ r: 'v', t: 'creme facial please' }])).toEqual(['Crème facial']);
    expect(names([{ r: 'v', t: 'hello there' }])).toEqual([]);
  });
  it('what the assistant suggested counts when the visitor just agrees', () => {
    expect(names([{ r: 'a', t: 'Would you like a check up?' }, { r: 'v', t: 'yes' }])).toEqual(['Check-up']);
  });
});
describe('a yes', () => {
  it('is only a plain yes', () => {
    for (const t of ['yes', 'Yes please', 'ok', 'go ahead', 'cancel it']) expect(saysYes(t), t).toBe(true);
    for (const t of ['no', "yes but don't cancel", 'yes, move it instead', 'ok wait', 'what?', 'I said yes to my dentist', '']) expect(saysYes(t), t).toBe(false);
  });
});
describe('addresses and links', () => {
  it('page addresses are plain and not reserved', () => {
    expect(slugify('Bright Smiles — Dental & Café Ltd.')).toBe('bright-smiles-dental-cafe-ltd');
    for (const s of ['abc', 'bright-smiles', 'a1-2b']) expect(validBookingSlug(s), s).toBe(true);
    for (const s of ['ab', '-abc', 'abc-', 'a--b', 'Abc', 'a b', 'manage', '../x', '', null, 'x'.repeat(51)]) expect(validBookingSlug(s), String(s)).toBe(false);
  });
  it('a link opens only the appointment it was made for', () => {
    const a = manageToken('cmabcdefghij1234'), b = manageToken('cmabcdefghij9999');
    expect(openToken(a)).toBe('cmabcdefghij1234');
    for (const bad of [`cmabcdefghij9999.${a.split('.')[1]}`, `${a}0`, a.slice(0, -1), 'cmabcdefghij1234', '', null, `${b.split('.')[0]}.${'0'.repeat(40)}`]) expect(openToken(bad)).toBeNull();
  });
});
