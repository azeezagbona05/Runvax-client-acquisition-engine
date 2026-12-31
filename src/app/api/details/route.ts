import { NextRequest, NextResponse } from 'next/server';
import { businessDetails, isPlaceId } from '@/lib/prospecting/businessDetails';
import { requireVerifiedUser } from '@/lib/requireUser';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  // Opening a prospect costs a Google lookup, so it is for verified accounts only.
  const user = await requireVerifiedUser(req);
  if (!user.ok) return user.response;
  try {
    const { searchParams } = new URL(req.url);
    const placeId = searchParams.get('id');

    if (!placeId) {
      return NextResponse.json({ error: 'Place ID required' }, { status: 400 });
    }
    if (!isPlaceId(placeId)) {
      return NextResponse.json({ error: 'Invalid place ID' }, { status: 400 });
    }

    return NextResponse.json(await businessDetails(placeId));
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : 'Unknown error';
    console.error('[/api/details]', msg);
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
