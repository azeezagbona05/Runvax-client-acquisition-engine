import { NextRequest } from 'next/server';
import { changeManaged, managedTimes } from '@/lib/crm/scheduling/bookingPage';
import { guarded, json, mayRead, NOT_FOUND, readWrite } from '@/lib/crm/scheduling/publicRoute';

export const dynamic = 'force-dynamic';
type P = { params: { token: string } };

/** PUBLIC, for whoever holds the signed link: times this appointment could move to. */
export const GET = (req: NextRequest, { params }: P) => guarded(async () => {
  const refuse = await mayRead(req); if (refuse) return refuse;
  const times = await managedTimes(params.token, req.nextUrl.searchParams.get('from'));
  return times ? json(200, { ok: true, ...times }) : json(404, NOT_FOUND);
});

/** PUBLIC, for whoever holds the signed link: { action: 'cancel' } or { action: 'move', start }. The business's notice period applies. */
export const POST = (req: NextRequest, { params }: P) => guarded(async () => {
  const r = await readWrite(req); if ('refuse' in r) return r.refuse;
  const a = await changeManaged(params.token, r.body); return json(a.status, a.body);
});
