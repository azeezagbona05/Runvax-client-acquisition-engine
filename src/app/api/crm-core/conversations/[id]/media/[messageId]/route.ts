import { NextRequest } from 'next/server';
import { crmRoute } from '@/lib/crm/core/route';
import { conversationMedia } from '@/lib/crm/core/conversations';

export const dynamic = 'force-dynamic';

/**
 * Opens a file from a WhatsApp conversation for a team member. The file is fetched from Meta on demand and passed through; it is never stored.
 * Only JPEG/PNG/WebP images may display inside the page; everything else downloads. The headers stop a customer's file from ever running as a page.
 */
export const GET = (req: NextRequest, { params }: { params: { id: string; messageId: string } }) => crmRoute(req, 'agent', async (a) => {
  const f = await conversationMedia(a, params.id, params.messageId);
  const name = encodeURIComponent(f.filename).replace(/['()]/g, escape);
  return new Response(f.bytes as BodyInit, { status: 200, headers: {
    'Content-Type': f.mime, 'Content-Length': String(f.bytes.length), 'Content-Disposition': `${f.inline ? 'inline' : 'attachment'}; filename*=UTF-8''${name}`,
    'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; sandbox", 'Cache-Control': 'private, no-store', 'Cross-Origin-Resource-Policy': 'same-origin',
  } });
});
