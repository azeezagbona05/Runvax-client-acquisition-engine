/** The three FINAL permission decisions (D1 viewer contacts, D2 shared integrations, D3 campaign sending), pinned as a table. */
import { describe, it, expect } from 'vitest';
import { can, ROLES, type Role } from '@/lib/org/roles';
import { sendVerdict } from '@/lib/org/sendAuth';

describe('D2 shared integrations', () => {
  it.each([
    ['owner', true, true], ['admin', true, true], ['manager', true, false], ['agent', true, false], ['viewer', false, false],
  ] as Array<[Role, boolean, boolean]>)('%s: use=%s manage=%s', (role, use, manage) => {
    expect(can(role, 'integration.use')).toBe(use);
    expect(can(role, 'integration.read')).toBe(use);
    expect(can(role, 'integration.manage')).toBe(manage);
  });
  it('covers every role', () => { expect(ROLES).toHaveLength(5); });
});

describe('D3 who may send a campaign', () => {
  const mine = { userId: 'me', senderKind: 'org', waSenderKind: 'org' };
  const theirs = { userId: 'them', senderKind: 'org', waSenderKind: 'org' };
  const theirsPersonal = { userId: 'them', senderKind: 'personal', waSenderKind: 'personal' };
  const ok = (role: string | null, c: typeof mine, channel?: 'email' | 'whatsapp') => sendVerdict({ userId: 'me', role }, { ...c, channel }).ok;
  it('creators send their own (any sender kind) unless they are viewers', () => {
    for (const role of ['owner', 'admin', 'manager', 'agent', null]) { expect(ok(role, mine)).toBe(true); expect(ok(role, { ...mine, senderKind: 'personal', waSenderKind: 'personal' }, 'whatsapp')).toBe(true); }
    expect(ok('viewer', mine)).toBe(false);
  });
  it('managers, admins and owners send any organization-sender campaign, on both channels', () => {
    for (const role of ['manager', 'admin', 'owner']) { expect(ok(role, theirs)).toBe(true); expect(ok(role, theirs, 'whatsapp')).toBe(true); }
  });
  it('agents and viewers never send other members\' campaigns; flag-off (no role) never either', () => {
    for (const role of ['agent', 'viewer', null]) { expect(ok(role, theirs)).toBe(false); expect(ok(role, theirs, 'whatsapp')).toBe(false); }
  });
  it('nobody sends from another person\'s PERSONAL mailbox or number, whatever their role (no silent fallback, no borrowed credentials)', () => {
    for (const role of ['manager', 'admin', 'owner']) { expect(ok(role, theirsPersonal)).toBe(false); expect(ok(role, theirsPersonal, 'whatsapp')).toBe(false); }
  });
});
