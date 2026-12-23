import { NextResponse } from 'next/server';
import { isFail, type Fail } from './domains';

/** Maps a service result to a response. Failures carry their own status and a plain-language message. */
export const reply = <T extends object>(r: T | Fail, ok: number = 200) =>
  isFail(r) ? NextResponse.json({ error: r.error, ...('errors' in r ? { errors: (r as { errors?: string[] }).errors } : {}), ...('critical' in r ? { critical: (r as { critical?: string }).critical } : {}) }, { status: r.status, headers: { 'Cache-Control': 'no-store' } })
    : NextResponse.json(r, { status: ok, headers: { 'Cache-Control': 'no-store' } });
export type P1 = { params: Promise<{ id: string }> };
export type P2 = { params: Promise<{ id: string; recordId: string }> };
export const body = async (req: Request) => (await req.json().catch(() => ({}))) as Record<string, unknown>;
