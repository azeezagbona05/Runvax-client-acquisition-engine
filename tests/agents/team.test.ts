import { describe, it, expect } from 'vitest';
import { agentDuties, responsibilitiesOf, sortTasks, totalsOf, type Employee, type Task } from '@/lib/agents/team';

const task = (state: Task['state'], at: string): Task => ({ id: `${state}${at}`, employeeId: 'a', title: '', detail: '', state, at, href: null });
const agent = (kind: string, status: string, config: object = {}) => ({ id: 'a1', kind, status, config, nextRunAt: new Date('2026-12-30T00:00:00Z') });

describe('workforce figures', () => {
  it('keeps open work however old, but only recent completed work, newest first', () => {
    const out = sortTasks([task('completed', '2026-01-01'), task('failed', '2026-01-02'), task('completed', '2026-12-02')], new Date('2026-12-01'));
    expect(out.map((t) => t.id)).toEqual(['completed2026-12-02', 'failed2026-01-02']);
  });
  it('counts built-in specialists apart from the employees the owner created', () => {
    const e = (kind: Employee['kind'], status: Employee['status']) => ({ kind, status }) as Employee;
    expect(totalsOf([e('assistant', 'Working'), e('visibility', 'Paused'), e('campaign', 'Working')], [task('running', '1'), task('approval', '2')]))
      .toEqual({ employees: 2, builtIn: 1, active: 1, completed: 0, running: 1, attention: 0, approval: 1 });
  });
});

describe('work schedule', () => {
  it('speaks in plain words and shows no next run unless the job would really run', () => {
    const on = agentDuties(agent('visibility', 'active', { cadence: 'weekly' }), true);
    expect(on[0]).toMatchObject({ when: 'Every week', on: true, next: '2026-12-30T00:00:00.000Z' });
    expect(agentDuties(agent('visibility', 'active'), false)[0]).toMatchObject({ when: 'Needs a Professional plan to run by itself', on: false, next: null });
    expect(agentDuties(agent('visibility', 'paused'), true)[0]).toMatchObject({ on: false, next: null });
    expect(agentDuties(agent('assistant', 'active'), false)[0]).toMatchObject({ when: 'Any time a visitor writes', on: true });
  });
  it('lists publishing by itself only on autopilot', () => {
    expect(agentDuties(agent('visibility', 'active'), true)).toHaveLength(2);
    expect(agentDuties(agent('visibility', 'active', { publishMode: 'autopilot' }), true)).toHaveLength(3);
    expect(responsibilitiesOf('visibility', {})).toContain('Publish articles after you approve them');
  });
});
