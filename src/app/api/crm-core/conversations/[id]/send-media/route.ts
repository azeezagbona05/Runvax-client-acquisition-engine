import { NextRequest, NextResponse } from 'next/server';
import { crmRoute } from '@/lib/crm/core/route';
import { staffReply } from '@/lib/crm/core/conversations';
import { rateLimit } from '@/lib/rateLimiter';
import { CrmError } from '@/lib/crm/core/service';
import { MAX_UPLOAD_BYTES } from '@/lib/whatsapp/media';

export const dynamic = 'force-dynamic';

/** multipart/form-data: file (JPEG/PNG image or PDF/Office/text document) and an optional caption. Sends it on WhatsApp inside the 24-hour window; takes the conversation over like any staff reply. */
export const POST = (req: NextRequest, { params }: { params: { id: string } }) => crmRoute(req, 'agent', async (a) => {
  if (!rateLimit(`crm-reply:${a.userId}`, { maxRequests: 30, windowMs: 60_000 }).ok) throw new CrmError(429, 'You are sending very quickly. Wait a moment.');
  if (Number(req.headers.get('content-length') ?? 0) > MAX_UPLOAD_BYTES + 512 * 1024) throw new CrmError(413, 'That file is too large (the limit is 10 MB).');
  let form: FormData; try { form = await req.formData(); } catch { throw new CrmError(400, 'Choose a file to send.'); }
  const f = form.get('file'); if (!f || typeof f === 'string') throw new CrmError(400, 'Choose a file to send.');
  if (f.size > MAX_UPLOAD_BYTES) throw new CrmError(413, 'That file is too large (the limit is 10 MB).');
  const bytes = new Uint8Array(await f.arrayBuffer());
  return NextResponse.json(await staffReply(a, params.id, undefined, undefined, { bytes, mime: String(f.type || '').toLowerCase(), name: f.name, caption: form.get('caption') }), { status: 201 });
});
