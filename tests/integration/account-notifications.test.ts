/** The tips-and-offers preference on a REAL disposable MySQL: it writes the same 'optout' marker the unsubscribe link writes, and only for the signed-in person. */
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';

const authed = vi.hoisted(() => ({ userId: 'u_nt_a' as string | null }));
vi.mock('@/lib/requireUser', () => ({
  requireUser: vi.fn(async () => (authed.userId ? { ok: true, userId: authed.userId } : { ok: false, response: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) })),
  requireVerifiedUser: vi.fn(),
}));

import { prisma } from '@/lib/prisma';
import { GET, PUT } from '@/app/api/account/notifications/route';

const put = (userId: string | null, body: unknown) => { authed.userId = userId; return PUT(new NextRequest('http://localhost/api/account/notifications', { method: 'PUT', body: JSON.stringify(body) })); };
const get = (userId: string | null) => { authed.userId = userId; return GET(new NextRequest('http://localhost/api/account/notifications')); };
const wipe = async () => { await prisma.user.deleteMany({ where: { id: { startsWith: 'u_nt_' } } }); };

beforeAll(async () => { await wipe(); for (const id of ['u_nt_a', 'u_nt_b']) await prisma.user.create({ data: { id, email: `${id}@nt.test`, name: id, emailVerified: new Date() } }); });
afterAll(wipe);

describe('tips and offers preference', () => {
  it('requires sign-in', async () => { expect((await get(null)).status).toBe(401); expect((await put(null, { tipsAndOffers: false })).status).toBe(401); });
  it('is on by default, and switching off writes the unsubscribe marker for that person only', async () => {
    expect((await (await get('u_nt_a')).json()).tipsAndOffers).toBe(true);
    expect((await put('u_nt_a', { tipsAndOffers: false })).status).toBe(200);
    expect((await (await get('u_nt_a')).json()).tipsAndOffers).toBe(false);
    expect(await prisma.lifecycleEmail.count({ where: { userId: 'u_nt_a', key: 'optout' } })).toBe(1);
    expect((await (await get('u_nt_b')).json()).tipsAndOffers).toBe(true);
    expect(await prisma.lifecycleEmail.count({ where: { userId: 'u_nt_b', key: 'optout' } })).toBe(0);
  });
  it('is repeatable and can be switched back on', async () => {
    await put('u_nt_a', { tipsAndOffers: false });
    expect(await prisma.lifecycleEmail.count({ where: { userId: 'u_nt_a', key: 'optout' } })).toBe(1);
    await put('u_nt_a', { tipsAndOffers: true });
    expect((await (await get('u_nt_a')).json()).tipsAndOffers).toBe(true);
  });
  it('rejects anything but a boolean', async () => { expect((await put('u_nt_a', { tipsAndOffers: 'no' })).status).toBe(400); expect((await put('u_nt_a', {})).status).toBe(400); });
});
