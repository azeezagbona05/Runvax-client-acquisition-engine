import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/adminAuth';
import { analyticsMissing, searchConsoleMissing } from '@/lib/growth/google';
import { RANGES, section } from '@/lib/growth/metrics';
import { ga4Organic, organicTraffic, organicVsGoogle } from '@/lib/growth/organic';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function GET(req: NextRequest) {
  const admin = await requireAdmin();
  if (!admin.ok) return admin.response;
  const asked = Number(req.nextUrl.searchParams.get('days'));
  const days = (RANGES as readonly number[]).includes(asked) ? asked : 28;
  const [traffic, google, ga4] = await Promise.all([
    section(() => organicTraffic(days)),
    section(() => organicVsGoogle(days), searchConsoleMissing()),
    section(() => ga4Organic(days), analyticsMissing()),
  ]);
  return NextResponse.json({ days, traffic, google, ga4 }, { headers: { 'Cache-Control': 'no-store' } });
}
