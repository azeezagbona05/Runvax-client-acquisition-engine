/** Pure helpers for the CRM core: identity keys, vocabularies, custom-field checks and CSV. No database, no network. */

export const LEAD_SOURCES = ['ai_receptionist', 'website_form', 'website_chat', 'prospecting', 'campaign', 'whatsapp', 'telegram', 'manual', 'referral', 'integration'] as const;
export const LEAD_STATUSES = ['new', 'contacted', 'qualified', 'unqualified', 'converted', 'lost'] as const;
export const OPEN_LEAD_STATUSES = ['new', 'contacted', 'qualified'] as const;
export const QUALIFICATIONS = ['unknown', 'cold', 'warm', 'hot'] as const;
export const PRIORITIES = ['low', 'normal', 'high'] as const;
export const CONTACT_STATUSES = ['lead', 'customer', 'inactive'] as const;
export const FIELD_TYPES = ['text', 'number', 'date', 'select', 'boolean'] as const;
export const FIELD_ENTITIES = ['contact', 'lead', 'company'] as const;

const has = <T extends readonly string[]>(list: T, v: unknown): v is T[number] => typeof v === 'string' && (list as readonly string[]).includes(v);
export const isSource = (v: unknown) => has(LEAD_SOURCES, v);
export const isLeadStatus = (v: unknown) => has(LEAD_STATUSES, v);
export const isQualification = (v: unknown) => has(QUALIFICATIONS, v);
export const isPriority = (v: unknown) => has(PRIORITIES, v);
export const isContactStatus = (v: unknown) => has(CONTACT_STATUSES, v);

const EMAIL_RE = /^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>"]{2,}$/;

/** Lowercased, trimmed email, or null when it is not a plausible address. */
export function normEmail(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const e = v.trim().toLowerCase();
  return e.length <= 190 && EMAIL_RE.test(e) ? e : null;
}

/** Digits-only international phone (no +, no leading 0), or null when it is too short or long to be a number. A local number with a leading 0 takes `defaultCountry`. */
export function normPhone(v: unknown, defaultCountry = '234'): string | null {
  if (typeof v !== 'string') return null;
  const raw = v.trim();
  let d = raw.replace(/\D/g, '');
  if (!d) return null;
  if (raw.startsWith('+')) { /* already international */ }
  else if (raw.startsWith('00')) d = d.slice(2);
  else if (d.startsWith('0')) d = defaultCountry + d.replace(/^0+/, '');
  else if (d.length <= 10) d = defaultCountry + d;
  return d.length >= 8 && d.length <= 15 ? d : null;
}

export const normName = (v: unknown): string => (typeof v === 'string' ? v.trim().replace(/\s+/g, ' ').toLowerCase().slice(0, 200) : '');
export const cleanText = (v: unknown, max: number): string | null => {
  if (typeof v !== 'string') return null;
  const t = v.trim().replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');
  return t ? t.slice(0, max) : null;
};

/** Website host without scheme, path or www. Null for anything that is not a real host. */
export function domainOf(v: unknown): string | null {
  if (typeof v !== 'string' || !v.trim()) return null;
  try {
    const u = new URL(/^https?:\/\//i.test(v.trim()) ? v.trim() : `https://${v.trim()}`);
    const h = u.hostname.toLowerCase().replace(/^www\./, '');
    return /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(h) && h.length <= 190 ? h : null;
  } catch { return null; }
}

export function cleanTags(v: unknown): string[] {
  const arr = Array.isArray(v) ? v : typeof v === 'string' ? v.split(/[,;|]/) : [];
  const out: string[] = [];
  for (const t of arr) {
    const s = typeof t === 'string' ? t.trim().toLowerCase().replace(/\s+/g, '-').slice(0, 40) : '';
    if (s && !out.includes(s)) out.push(s);
    if (out.length >= 20) break;
  }
  return out;
}

export interface FieldDef { key: string; label: string; type: string; options?: unknown; required?: boolean }

/** Keep only values for defined fields, coerce them to the field type, and report what is wrong. Unknown keys are dropped, never stored. */
export function validateCustom(defs: FieldDef[], input: unknown, opts: { requireAll?: boolean } = {}): { value: Record<string, string | number | boolean>; errors: string[] } {
  const src = input && typeof input === 'object' && !Array.isArray(input) ? (input as Record<string, unknown>) : {};
  const value: Record<string, string | number | boolean> = {};
  const errors: string[] = [];
  for (const d of defs) {
    const raw = src[d.key];
    const empty = raw === undefined || raw === null || raw === '';
    if (empty) { if (d.required && opts.requireAll) errors.push(`${d.label} is required`); continue; }
    if (d.type === 'number') { const n = Number(raw); if (Number.isFinite(n)) value[d.key] = n; else errors.push(`${d.label} must be a number`); }
    else if (d.type === 'boolean') { value[d.key] = raw === true || raw === 'true' || raw === 'yes' || raw === '1'; }
    else if (d.type === 'date') { const t = typeof raw === 'string' ? Date.parse(raw) : NaN; if (Number.isFinite(t)) value[d.key] = new Date(t).toISOString().slice(0, 10); else errors.push(`${d.label} must be a date`); }
    else if (d.type === 'select') { const opts2 = Array.isArray(d.options) ? (d.options as unknown[]).map(String) : []; if (typeof raw === 'string' && opts2.includes(raw)) value[d.key] = raw; else errors.push(`${d.label} must be one of: ${opts2.join(', ')}`); }
    else value[d.key] = String(raw).slice(0, 500);
  }
  return { value, errors };
}

export const fieldKey = (label: string): string => label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40);

// ── CSV ──────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** A cell starting with = + - @ (or tab/CR) is run as a formula by spreadsheets: prefix it so exports are safe to open. */
export function csvCell(v: unknown): string {
  let s = v === null || v === undefined ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
export const toCsv = (header: string[], rows: unknown[][]): string => [header, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';

/** RFC 4180 style parser: quoted cells, doubled quotes, commas and newlines inside quotes. Strips a BOM. */
export function parseCsv(text: string, sep: ',' | ';' | '\t' = ','): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], cell = '', q = false;
  const s = text.replace(/^﻿/, '');
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) { if (c === '"') { if (s[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
    else if (c === '"') q = true;
    else if (c === sep) { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && s[i + 1] === '\n') i++; row.push(cell); cell = ''; if (row.some((x) => x.trim() !== '')) rows.push(row); row = []; }
    else cell += c;
  }
  row.push(cell);
  if (row.some((x) => x.trim() !== '')) rows.push(row);
  return rows;
}
