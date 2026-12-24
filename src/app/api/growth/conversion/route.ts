import { NextRequest } from 'next/server';
import { adminRoute, daysParam, json } from '@/lib/growth/api';
import { conversionData } from '@/lib/growth/conversion';
import { section } from '@/lib/growth/metrics';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  return adminRoute(async () => json({ conversion: await section(() => conversionData(daysParam(req))) }));
}
