// One place for the admin gate, date range, body parsing and safe error messages of the Phase 4 routes.
import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/adminAuth';
import { prisma } from '@/lib/prisma';

export const noStore = { 'Cache-Control': 'no-store' };
export const json = (data: unknown) => NextResponse.json(data, { headers: noStore });
export const fail = (error: string, status = 400) => NextResponse.json({ error }, { status, headers: noStore });
export const daysParam = (req: NextRequest, fallback = 28) => { const d = Number(req.nextUrl.searchParams.get('days')); return [7, 28, 90].includes(d) ? d : fallback; };
export const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
export const audit = (actorEmail: string, action: string, title: string, detail: string) => prisma.adminAuditLog.create({ data: { actorEmail, action, title, detail } }).catch(() => {});

export async function adminRoute(run: (admin: { email: string }) => Promise<Response>): Promise<Response> {
  const admin = await requireAdmin();
  if (!admin.ok) return admin.response;
  try { return await run(admin); } catch (e) {
    const code = (e as { code?: string }).code;
    const message = e instanceof Error ? e.message : 'That did not work.';
    console.error('[growth/api]', message);
    if (code === 'P2021') return fail('The growth tables are not in this database yet (migration 62).', 503);
    if (code === 'P2002') return fail('That already exists.', 409);
    if (code === 'P2025') return fail('That item no longer exists.', 404);
    return fail(/prisma|invocation/i.test(message) ? 'The database could not complete that.' : message.slice(0, 300), 500);
  }
}

export const readBody = async (req: NextRequest) => ((await req.json().catch(() => null)) ?? {}) as Record<string, unknown>;
