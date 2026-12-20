import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/adminAuth';
import { growthOverview, RANGES, type RangeDays } from '@/lib/growth/metrics';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function GET(req: NextRequest) {
  const admin = await requireAdmin();
  if (!admin.ok) return admin.response;
  const asked = Number(req.nextUrl.searchParams.get('days'));
  const days = (RANGES as readonly number[]).includes(asked) ? (asked as RangeDays) : 28;
  return NextResponse.json(await growthOverview(days), { headers: { 'Cache-Control': 'no-store' } });
}
