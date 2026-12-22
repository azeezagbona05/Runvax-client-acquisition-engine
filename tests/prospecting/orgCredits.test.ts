import { beforeEach, describe, expect, it, vi } from 'vitest';

type Row = { userId: string; orgId?: string | null; kind: string; source: string; credits: number; revealKey?: string | null; period?: string | null; createdAt: Date };
const db = vi.hoisted(() => {
  const s = { plan: 'pro', wallet: null as { balance: number } | null, ledger: [] as Row[] };
  const dup = () => Object.assign(new Error('dup'), { code: 'P2002' });
  return {
    s,
    prisma: {
      membership: { findFirst: async () => ({ userId: 'owner1' }) },
      user: { findUnique: async () => ({ plan: s.plan }) },
      payment: { findUnique: async () => null, count: async () => 1 },
      orgEmailWallet: {
        findUnique: async () => s.wallet,
        updateMany: async () => { if (!s.wallet || s.wallet.balance < 1) return { count: 0 }; s.wallet.balance -= 1; return { count: 1 }; },
        update: async () => { s.wallet!.balance += 1; return s.wallet; },
        upsert: async (a: { create: { balance: number }; update: { balance: { increment: number } } }) => { if (s.wallet) s.wallet.balance += a.update.balance.increment; else s.wallet = { balance: a.create.balance }; return s.wallet; },
      },
      emailCreditLedger: {
        aggregate: async (a: { where: { orgId: string; source: string } }) => ({ _sum: { credits: s.ledger.filter((r) => r.orgId === a.where.orgId && r.kind === 'reveal' && r.source === a.where.source).reduce((n, r) => n + r.credits, 0) } }),
        findFirst: async (a: { where: { orgId: string; revealKey: string } }) => s.ledger.find((r) => r.orgId === a.where.orgId && r.revealKey === a.where.revealKey) ?? null,
        create: async (a: { data: Omit<Row, 'createdAt'> }) => { if (a.data.revealKey && s.ledger.some((r) => r.orgId === a.data.orgId && r.revealKey === a.data.revealKey)) throw dup(); s.ledger.push({ ...a.data, createdAt: new Date() }); return {}; },
      },
    },
  };
});
vi.mock('@/lib/prisma', () => ({ prisma: db.prisma }));
import { PLAN_ALLOWANCE, chargeReveals, loadCredits } from '@/lib/emailCredits';

beforeEach(() => { Object.assign(db.s, { plan: 'pro', wallet: null, ledger: [] }); process.env.ORG_CREDITS = '1'; });

describe('organization credit pool', () => {
  it('draws one shared allowance from the owner plan, whoever in the org reveals', async () => {
    await chargeReveals('memberA', ['a@x.com'], 'org1');
    await chargeReveals('memberB', ['b@x.com'], 'org1');
    const s = await loadCredits('memberB', 'org1');
    expect(s.used).toBe(2);
    expect(s.remainingAllowance).toBe(PLAN_ALLOWANCE.pro - 2);
    expect(db.s.ledger.map((r) => r.userId)).toEqual(['memberA', 'memberB']);
  });
  it('never charges an email twice for the organization, even for another member (retry-safe)', async () => {
    const first = await chargeReveals('memberA', ['a@x.com'], 'org1');
    const again = await chargeReveals('memberB', ['A@x.com'], 'org1');
    expect(first.charged).toBe(1);
    expect(again).toMatchObject({ charged: 0, alreadyRevealed: 1 });
  });
  it('keeps organizations apart', async () => {
    await chargeReveals('u', ['a@x.com'], 'org1');
    const other = await chargeReveals('u', ['a@x.com'], 'org2');
    expect(other.charged).toBe(1);
    expect((await loadCredits('u', 'org2')).used).toBe(1);
  });
  it('spends the organization wallet after the allowance and reports what it cannot afford', async () => {
    db.s.plan = 'free';
    db.s.wallet = { balance: 1 };
    const r = await chargeReveals('u', ['a@x.com', 'b@x.com'], 'org1');
    expect(r).toMatchObject({ charged: 1, unaffordable: ['b@x.com'] });
    expect(db.s.wallet.balance).toBe(0);
  });
  it('ignores the pool when the flag is off', async () => {
    process.env.ORG_CREDITS = '0';
    await expect(loadCredits('u', 'org1')).rejects.toBeDefined(); // falls to the per-user path, whose tables this fake does not have
  });
});
