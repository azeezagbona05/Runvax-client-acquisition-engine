import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/adminAuth';
import { searchConsoleMissing } from '@/lib/growth/google';
import { RANGES, section } from '@/lib/growth/metrics';
import { searchPerformance } from '@/lib/growth/searchInsights';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function GET(req: NextRequest) {
  const admin = await requireAdmin();
  if (!admin.ok) return admin.response;
  const asked = Number(req.nextUrl.searchParams.get('days'));
  const days = (RANGES as readonly number[]).includes(asked) ? asked : 28;
  return NextResponse.json({ days, search: await section(() => searchPerformance(days), searchConsoleMissing()) }, { headers: { 'Cache-Control': 'no-store' } });
}
