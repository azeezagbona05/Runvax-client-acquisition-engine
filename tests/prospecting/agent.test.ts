import { describe, expect, it } from 'vitest';
import { applySuggestion, clampTarget, validatePlan, MAX_TARGET, MIN_TARGET } from '@/lib/prospecting/agent/plan';
import { MAX_PAGES_PER_STEP, PAGE_SIZE, qualify, runPlan, type Hit, type SearchFn } from '@/lib/prospecting/agent/run';

const erp = {
  icp: { summary: 'Manufacturers that need ERP.', buyerRoles: ['Operations Director'] }, target: 200,
  strategies: [
    { name: 'Core buyers', why: 'Direct owners of the problem', location: { locality: 'Nigeria', type: 'country' }, employeesMin: 50, employeesMax: 500, jobTitles: ['Operations Director', 'Managing Director', 'IT Director'], keywords: ['manufacturing'] },
    { name: 'Wider', why: 'Seniority only', location: { locality: 'Nigeria', type: 'country' }, levels: ['c_level', 'director_level'], keywords: ['manufacturing'] },
  ],
  suggestions: [{ reason: 'Heads of IT also buy', jobTitles: ['Head of IT'] }],
  unsupported: [{ ask: 'Uses SAP today', reason: 'Technologies used are not a filter.' }],
  assumptions: ['"IT director" includes "head of IT".'],
};

describe('validatePlan', () => {
  it('keeps real filters, reports the rest as unsupported, and treats the target as a goal', () => {
    const p = validatePlan('I sell ERP software to manufacturers in Nigeria', erp);
    expect(p.target).toBe(200);
    expect(p.strategies).toHaveLength(2);
    expect(p.strategies[0].filters).toMatchObject({ jobTitles: ['Operations Director', 'Managing Director', 'IT Director'], location: { locality: 'Nigeria', type: 'country' }, keywords: ['manufacturing'] });
    expect(p.strategies[0].filters.sizes).toContain('51-200');
    expect(p.unsupported.map((u) => u.ask)).toContain('Uses SAP today');
    expect(p.limits.join(' ')).toMatch(/not run by the agent|fewer matches/);
    expect(JSON.stringify(p)).not.toMatch(/there are \d+|exist/i);
  });
  it('drops invented filters and values outside the real lists', () => {
    const p = validatePlan('x'.repeat(20), { strategies: [{ name: 'bad', jobTitles: ['CEO'], levels: ['galaxy_brain'], revenue: '10m', industry: 'Space Mining' }] });
    expect(p.strategies[0].filters).toEqual({ jobTitles: ['CEO'] });
    expect(p.unsupported.some((u) => /Space Mining/.test(u.ask))).toBe(true);
  });
  it('skips strategies with no usable filter and de-duplicates identical ones; at most three', () => {
    const s = { jobTitles: ['Owner'] };
    const p = validatePlan('x'.repeat(20), { strategies: [{ name: 'empty' }, s, { ...s, name: 'same again' }, { jobTitles: ['A'] }, { jobTitles: ['B'] }, { jobTitles: ['C'] }] });
    expect(p.strategies.map((x) => x.filters.jobTitles![0])).toEqual(['Owner', 'A', 'B']);
  });
  it('clamps the target and falls back to a default; garbage input gives an empty plan, not a crash', () => {
    expect([clampTarget(1), clampTarget(99999), clampTarget('x'), clampTarget(250)]).toEqual([MIN_TARGET, MAX_TARGET, 100, 250]);
    expect(validatePlan('x'.repeat(20), 'nonsense').strategies).toEqual([]);
  });
  it('a suggestion adds to a strategy without replacing or duplicating anything', () => {
    const p = validatePlan('x'.repeat(20), erp);
    const f = applySuggestion(p.strategies[0].filters, p.suggestions[0].patch);
    expect(f.jobTitles).toEqual(['Operations Director', 'Managing Director', 'IT Director', 'Head of IT']);
    expect(applySuggestion(f, p.suggestions[0].patch).jobTitles).toHaveLength(4);
  });
});

const hit = (id: string, title: string | null): Hit => ({ providerId: id, firstName: 'F' + id, lastNameMasked: 'Ob***e', title, company: { name: 'Co ' + id }, has: { email: true, directPhone: false } });

describe('qualify', () => {
  it('grades only from the title Apollo returned', () => {
    const f = { jobTitles: ['Operations Director'], levels: ['director_level' as const] };
    expect(qualify(hit('1', 'Operations Director'), f).fit).toBe('strong');
    expect(qualify(hit('2', 'Finance Director'), f).fit).toBe('possible');
    expect(qualify(hit('3', 'Receptionist'), f).fit).toBe('weak');
    expect(qualify(hit('4', null), f).fit).toBe('weak');
  });
  it('does not pretend to check a title nobody asked for', () => {
    expect(qualify(hit('1', 'Anything'), { location: { locality: 'Lagos', type: 'city' } })).toMatchObject({ fit: 'possible', reason: expect.stringMatching(/not checked/) });
  });
});

describe('runPlan', () => {
  const strat = (id: string, titles: string[]) => ({ id, name: id, why: '', notes: [], filters: { jobTitles: titles } });
  const pages = (all: Hit[], total = all.length): SearchFn => async (_f, page) => ({ ok: true, data: { hits: all.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE), total } });

  it('stops at the target, skips later strategies, and says it was reached', async () => {
    const all = Array.from({ length: 30 }, (_, i) => hit('a' + i, 'Owner'));
    const r = await runPlan({ strategies: [strat('s1', ['Owner']), strat('s2', ['Owner'])], target: 10, search: pages(all) });
    expect(r.stopped).toBe('target_reached'); expect(r.steps[1].state).toBe('skipped');
    expect(r.candidates.filter((c) => c.fit !== 'weak').length).toBeGreaterThanOrEqual(10);
  });
  it('counts a person found by two strategies once', async () => {
    const same = [hit('x1', 'Owner'), hit('x2', 'Owner')];
    const r = await runPlan({ strategies: [strat('s1', ['Owner']), strat('s2', ['Owner'])], target: 50, search: pages(same) });
    expect(r.candidates).toHaveLength(2); expect(r.steps[1]).toMatchObject({ seen: 2, added: 0 });
  });
  it('reports the real shortfall instead of inflating it, and keeps weak matches out of the count', async () => {
    const r = await runPlan({ strategies: [strat('s1', ['Owner'])], target: 50, search: pages([hit('1', 'Owner'), hit('2', 'Cleaner')]) });
    expect(r.stopped).toBe('no_more_results'); expect(r.message).toMatch(/Found 1 suitable people of the 50/); expect(r.message).toMatch(/no more matches/);
  });
  it('pages through results and stops at the page limit with an honest message', async () => {
    let calls = 0;
    const search: SearchFn = async (_f, page) => { calls++; return { ok: true, data: { hits: Array.from({ length: PAGE_SIZE }, (_, i) => hit(`p${page}-${i}`, 'Cleaner')), total: 9999 } }; };
    const r = await runPlan({ strategies: [strat('s1', ['Owner'])], target: 50, search });
    expect(calls).toBe(MAX_PAGES_PER_STEP); expect(r.stopped).toBe('page_limit'); expect(r.message).toMatch(/more matches exist/);
  });
  it('stops on the first hard error with its message (for example no Apollo key) and runs nothing else', async () => {
    let calls = 0;
    const search: SearchFn = async () => { calls++; return { ok: false, status: 409, message: 'Connect your Apollo key.', needsKey: true }; };
    const r = await runPlan({ strategies: [strat('s1', ['Owner']), strat('s2', ['Owner'])], target: 5, search });
    expect(calls).toBe(1); expect(r).toMatchObject({ stopped: 'error', message: 'Connect your Apollo key.' }); expect(r.steps[0].state).toBe('failed');
  });
  it('can be canceled between pages and keeps what it found', async () => {
    let stop = false;
    const search: SearchFn = async (_f, page) => { if (page === 1) stop = true; return { ok: true, data: { hits: Array.from({ length: PAGE_SIZE }, (_, i) => hit(`c${i}`, 'Owner')), total: 9999 } }; };
    const r = await runPlan({ strategies: [strat('s1', ['Owner'])], target: 500, search, isCanceled: () => stop });
    expect(r.stopped).toBe('canceled'); expect(r.candidates).toHaveLength(PAGE_SIZE);
  });
});
