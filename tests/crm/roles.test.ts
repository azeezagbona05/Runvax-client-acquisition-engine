import { describe, it, expect } from 'vitest';
import { capsOf, roleOf } from '@/components/acq/crm/roles';

describe('CRM role display', () => {
  it('maps legacy roles and reads the real role in organization mode', () => {
    expect(roleOf({ role: 'member' })).toBe('agent');
    expect(roleOf({ role: 'member', orgRole: 'manager', mode: 'org' })).toBe('manager');
    expect(roleOf({ role: 'owner' })).toBe('owner');
  });
  it('matches the server rules', () => {
    const c = (orgRole: string) => capsOf({ role: 'member', orgRole, mode: 'org' });
    expect(c('owner')).toMatchObject({ canWrite: true, canAssignAny: true, canManageTeam: true, seesEverything: true });
    expect(c('admin')).toMatchObject({ canWrite: true, canAssignAny: true, canManageTeam: true });
    expect(c('manager')).toMatchObject({ canWrite: true, canAssignAny: true, canManageTeam: false, seesEverything: true });
    expect(c('agent')).toMatchObject({ canWrite: true, canAssignAny: false, canManageTeam: false, seesEverything: false });
    expect(c('viewer')).toMatchObject({ canWrite: false, canAssignAny: false, canManageTeam: false, seesEverything: false });
  });
  it('legacy accounts keep the old two-role behaviour', () => {
    expect(capsOf({ role: 'member' })).toMatchObject({ canAssignAny: false, fiveRoles: false, seesEverything: true });
    expect(capsOf({ role: 'admin' })).toMatchObject({ canAssignAny: true, canManageTeam: true });
  });
});
