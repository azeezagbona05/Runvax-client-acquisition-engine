import { describe, it, expect } from 'vitest';
import { sanitizeForm, defaultForm, MAX_FORM_FIELDS } from '@/lib/studio/page/content';
import { cleanAnswer } from '@/lib/studio/forms/submit';

const q = (o: Record<string, unknown>) => ({ key: 'q_abc123', label: 'Q', required: false, type: 'text', ...o });

describe('dynamic form fields', () => {
  it('keeps forms saved before custom questions existed working', () => {
    const f = sanitizeForm({ fields: [{ key: 'name', label: 'Name', required: true }, { key: 'email', label: 'Email', required: true }] });
    expect(f.fields.map((x) => [x.key, x.type, x.required])).toEqual([['name', 'text', true], ['email', 'email', true]]);
  });
  it('keeps custom questions of each type and ignores anything unknown or forged', () => {
    const f = sanitizeForm({ fields: [
      { key: 'email', required: true },
      q({ key: 'q_aaaa11', type: 'select', label: 'Service', options: ['Whitening', 'Braces', 'Whitening', ''] }),
      q({ key: 'q_bbbb22', type: 'checkbox' }), q({ key: 'q_cccc33', type: 'number', placeholder: 'Age' }), q({ key: 'q_dddd44', type: 'date' }),
      q({ key: 'q_eeee55', type: 'script' }), q({ key: 'not-valid' }), q({ key: 'ssn' }), q({ key: 'q_aaaa11', label: 'duplicate' }),
    ] });
    expect(f.fields.map((x) => `${x.key}:${x.type}`)).toEqual(['email:email', 'q_aaaa11:select', 'q_bbbb22:checkbox', 'q_cccc33:number', 'q_dddd44:date', 'q_eeee55:text']);
    expect(f.fields[1].options).toEqual(['Whitening', 'Braces']);
    expect(f.fields[3].placeholder).toBe('Age'); expect(f.fields[2].placeholder).toBe('');
  });
  it('turns a dropdown with fewer than two choices into a short answer, and caps the number of fields and choices', () => {
    expect(sanitizeForm({ fields: [{ key: 'email' }, q({ type: 'select', options: ['Only one'] })] }).fields[1].type).toBe('text');
    const many = Array.from({ length: 30 }, (_, i) => q({ key: `q_x${String(i).padStart(4, '0')}` }));
    expect(sanitizeForm({ fields: [{ key: 'email' }, ...many] }).fields.length).toBe(MAX_FORM_FIELDS);
    expect(sanitizeForm({ fields: [{ key: 'email' }, q({ type: 'select', options: Array.from({ length: 40 }, (_, i) => `o${i}`) })] }).fields[1].options.length).toBe(12);
  });
  it('always keeps a way to reply, even when only custom questions are sent', () => {
    expect(sanitizeForm({ fields: [q({})] }).fields.some((x) => x.key === 'email')).toBe(true);
    expect(defaultForm().fields.map((x) => x.type)).toEqual(['text', 'email', 'phone', 'textarea']);
  });
  it('accepts only answers the question itself allows', () => {
    const sel = sanitizeForm({ fields: [{ key: 'email' }, q({ type: 'select', options: ['A', 'B'] })] }).fields[1];
    expect(cleanAnswer(sel, 'A')).toBe('A'); expect(cleanAnswer(sel, 'C')).toBeNull(); expect(cleanAnswer(sel, '')).toBe('');
    const num = { ...sel, type: 'number' as const }; expect(cleanAnswer(num, '12,5')).toBe('12.5'); expect(cleanAnswer(num, 'abc')).toBeNull(); expect(cleanAnswer(num, '1e9')).toBeNull();
    const date = { ...sel, type: 'date' as const }; expect(cleanAnswer(date, '2026-12-22')).toBe('2026-12-22'); expect(cleanAnswer(date, '2026-13-45')).toBeNull(); expect(cleanAnswer(date, 'tomorrow')).toBeNull();
    const chk = { ...sel, type: 'checkbox' as const }; expect(cleanAnswer(chk, true)).toBe('Yes'); expect(cleanAnswer(chk, 'on')).toBe('Yes'); expect(cleanAnswer(chk, false)).toBe(''); expect(cleanAnswer(chk, 'maybe')).toBe('');
    const txt = { ...sel, type: 'text' as const }; expect(cleanAnswer(txt, 'x'.repeat(900))!.length).toBe(300);
  });
});
