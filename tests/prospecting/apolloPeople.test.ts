import { describe, it, expect, vi, afterEach } from 'vitest';
import { buildQuery, parsePerson, apolloPeople, revealEmails, MAX_PER_PAGE, MAX_PAGE } from '@/lib/prospecting/providers/apollo';
import { cleanFilters, hasAnyFilter } from '@/lib/prospecting/peopleQuery';

afterEach(() => vi.unstubAllGlobals());

describe('Apollo query mapping', () => {
  it('maps levels, sizes, titles and place to Apollo parameters', () => {
    const { params } = buildQuery({ levels: ['c_level', 'staff'], sizes: ['1-10', '11-50'], jobTitles: ['Owner'], location: { locality: 'Lagos', type: 'city' } }, 2, 25);
    expect(params.getAll('person_seniorities[]')).toEqual(['c_suite', 'senior', 'entry']);
    expect(params.getAll('organization_num_employees_ranges[]')).toEqual(['1,10', '11,50']);
    expect(params.getAll('person_titles[]')).toEqual(['Owner']);
    expect(params.getAll('person_locations[]')).toEqual(['Lagos']);
    expect(params.get('page')).toBe('2');
  });
  it('says so when industry is only a keyword match', () => {
    const { params, notes } = buildQuery({ industry: 'Dentists' }, 1, 25);
    expect(params.get('q_keywords')).toBe('Dentists');
    expect(notes.join(' ')).toMatch(/free text/);
  });
  it('clamps page and page size to what Apollo allows', () => {
    const { params } = buildQuery({ industry: 'x' }, 9999, 5000);
    expect(params.get('page')).toBe(String(MAX_PAGE));
    expect(params.get('per_page')).toBe(String(MAX_PER_PAGE));
  });
});

describe('parsePerson', () => {
  it('keeps the masked surname, attributes each field and never invents contact data', () => {
    const p = parsePerson({ id: 'a1', first_name: 'Ada', last_name_obfuscated: 'Ob***e', title: 'Owner', organization: { name: 'Acme Dental' }, has_email: true, email: 'leak@x.com' }, '2026-12-23T00:00:00Z')!;
    expect(p).toMatchObject({ providerId: 'a1', firstName: 'Ada', lastNameMasked: 'Ob***e', title: 'Owner', company: { name: 'Acme Dental' }, has: { email: true, directPhone: false } });
    expect(p.sources.title).toEqual({ provider: 'apollo', fetchedAt: '2026-12-23T00:00:00Z' });
    expect(JSON.stringify(p)).not.toContain('leak@x.com');
  });
  it('drops a record with no provider id', () => { expect(parsePerson({ first_name: 'No id' }, 'now')).toBeNull(); });
});

describe('apolloPeople.search', () => {
  const stub = (status: number, json: unknown) => vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(json), { status })));
  it('returns hits with zero credits spent and sends the key as a header, not in the URL', async () => {
    stub(200, { total_entries: 2, people: [{ id: 'a' }, { id: 'b', first_name: 'B' }, { first_name: 'bad' }] });
    const r = await apolloPeople.search('KEY', { jobTitles: ['Owner'] }, { page: 1, perPage: 25 });
    expect(r.ok && r.result.hits.map((h) => h.providerId)).toEqual(['a', 'b']);
    expect(r.ok && r.result.creditsSpent).toBe(0);
    const [url, init] = (fetch as unknown as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(String(url)).not.toContain('KEY');
    expect((init as RequestInit).headers).toMatchObject({ 'x-api-key': 'KEY' });
  });
  it.each([[401, 'key_rejected'], [429, 'rate_limited'], [422, 'bad_filters'], [500, 'unavailable']])('maps HTTP %i to %s', async (status, kind) => {
    stub(status, {});
    const r = await apolloPeople.search('K', { jobTitles: ['x'] }, { page: 1, perPage: 5 });
    expect(!r.ok && r.error.kind).toBe(kind);
  });
  it('reports a network failure as unavailable', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('down'); }));
    const r = await apolloPeople.search('K', { jobTitles: ['x'] }, { page: 1, perPage: 5 });
    expect(!r.ok && r.error.kind).toBe('unavailable');
  });
});

describe('cleanFilters', () => {
  it('drops unknown keys and invalid values', () => {
    const f = cleanFilters({ jobTitles: ['Owner', 5, 'Owner'], levels: ['c_level', 'god'], sizes: ['1-10', '9-9'], location: { locality: 'Lagos', type: 'planet' }, evil: 1 });
    expect(f).toEqual({ jobTitles: ['Owner'], levels: ['c_level'], sizes: ['1-10'] });
  });
  it('treats an empty body as no filters', () => { expect(hasAnyFilter(cleanFilters(null))).toBe(false); });
});

describe('revealEmails', () => {
  const stub = (status: number, json: unknown) => vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(json), { status })));
  it('asks by id only, never for phone numbers or personal emails, with the key in a header', async () => {
    stub(200, { matches: [] });
    await revealEmails('KEY', ['a', 'b']);
    const [url, init] = (fetch as unknown as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(String(url)).toContain('/people/bulk_match'); expect(String(url)).toContain('reveal_phone_number=false'); expect(String(url)).toContain('reveal_personal_emails=false'); expect(String(url)).not.toContain('KEY');
    expect(JSON.parse(String((init as RequestInit).body))).toEqual({ details: [{ id: 'a' }, { id: 'b' }] });
  });
  it('matches by id (not position), skips nulls and unknown ids, and drops placeholder or malformed addresses', async () => {
    stub(200, { credits_consumed: 1, matches: [null, { id: 'b', email: 'B@Co.test', email_status: 'verified', linkedin_url: 'https://www.linkedin.com/in/b' }, { id: 'a', email: 'email_not_unlocked@domain.com' }, { id: 'zzz', email: 'x@y.test' }, { id: 'c', email: 'not-an-email' }] });
    const r = await revealEmails('K', ['a', 'b', 'c']);
    expect(r.ok && r.result.creditsConsumed).toBe(1);
    expect(r.ok && r.result.matches.b).toMatchObject({ email: 'b@co.test', emailStatus: 'verified' });
    expect(r.ok && r.result.matches.a.email).toBeNull(); expect(r.ok && r.result.matches.c.email).toBeNull();
    expect(r.ok && 'zzz' in r.result.matches).toBe(false);
  });
  it('sends at most 10 people per call', async () => {
    stub(200, { matches: [] });
    await revealEmails('K', Array.from({ length: 15 }, (_, i) => `id${i}`));
    const [, init] = (fetch as unknown as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(JSON.parse(String((init as RequestInit).body)).details).toHaveLength(10);
  });
  it.each([[401, 'key_rejected'], [429, 'rate_limited'], [422, 'bad_filters'], [503, 'unavailable']])('maps HTTP %i to %s', async (status, kind) => {
    stub(status, {}); const r = await revealEmails('K', ['a']); expect(!r.ok && r.error.kind).toBe(kind);
  });
});
