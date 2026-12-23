import { describe, expect, it } from 'vitest';
import { hasTargets, rankPeople, titleScore } from '@/lib/prospecting/titleMatch';

describe('titleMatch', () => {
  const t = { jobTitles: ['managing director'], levels: ['c_level'] };
  it('scores an asked-for title highest, a seniority fit lower, anything else zero', () => {
    expect(titleScore('Managing Director', t)).toBe(2);
    expect(titleScore('Chief Dental Officer', t)).toBe(1);
    expect(titleScore('Receptionist', t)).toBe(0);
    expect(titleScore(undefined, t)).toBe(0);
  });
  it('does not match inside other words', () => {
    expect(titleScore('Admin assistant', { levels: ['c_level'] })).toBe(0);
  });
  it('ranks best fit first and keeps ties in their original order', () => {
    const people = [{ title: 'Receptionist', n: 1 }, { title: 'Owner', n: 2 }, { title: 'Managing Director', n: 3 }, { title: 'Hygienist', n: 4 }];
    expect(rankPeople(people, t).map((p) => p.n)).toEqual([3, 2, 1, 4]);
  });
  it('leaves the order alone with no targets', () => {
    const people = [{ title: 'a' }, { title: 'b' }];
    expect(hasTargets({})).toBe(false);
    expect(rankPeople(people, {})).toBe(people);
  });
});
