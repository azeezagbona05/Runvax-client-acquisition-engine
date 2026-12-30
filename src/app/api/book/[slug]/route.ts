import { NextRequest } from 'next/server';
import { bookFromPage, loadBookingPage, pageTimes } from '@/lib/crm/scheduling/bookingPage';
import { guarded, json, mayRead, NOT_FOUND, readWrite } from '@/lib/crm/scheduling/publicRoute';

export const dynamic = 'force-dynamic';
type P = { params: { slug: string } };

/** PUBLIC: free times for one service. The organization comes from the page address, never from the request. ?service=&staff=&from=YYYY-MM-DD */
export const GET = (req: NextRequest, { params }: P) => guarded(async () => {
  const refuse = await mayRead(req); if (refuse) return refuse;
  const page = await loadBookingPage(params.slug), q = req.nextUrl.searchParams;
  const times = page ? await pageTimes(page, { service: q.get('service'), staff: q.get('staff'), from: q.get('from') }) : null;
  return times ? json(200, { ok: true, ...times }) : json(404, NOT_FOUND);
});

/** PUBLIC: a customer books one of those times. Everything is checked again on the server. */
export const POST = (req: NextRequest, { params }: P) => guarded(async () => {
  const r = await readWrite(req); if ('refuse' in r) return r.refuse;
  const page = await loadBookingPage(params.slug); if (!page) return json(404, NOT_FOUND);
  const a = await bookFromPage(page, r.body); return json(a.status, a.body);
});
