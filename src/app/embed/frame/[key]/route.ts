import { NextRequest } from 'next/server';
import { embedEnabled } from '@/lib/studio/forms/flag';
import { validFormKey } from '@/lib/studio/forms/embed';

export const dynamic = 'force-dynamic';

/**
 * The form on a page of its own, for website builders that strip scripts: the business pastes an <iframe> instead. It is plain HTML with no RUNVAX navigation,
 * no analytics and no cookies, and it loads the same form script as the script embed. Whether the form exists is decided by that script, not here.
 */
export async function GET(req: NextRequest, { params }: { params: Promise<{ key: string }> }) {
  const key = (await params).key;
  if (!embedEnabled() || !validFormKey(key)) return new Response('Not found', { status: 404 });
  const c = req.nextUrl.searchParams.get('c') ?? '';
  const color = /^#?[0-9a-fA-F]{6}$/.test(c) ? ` data-color="#${c.replace('#', '')}"` : '';
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Form</title><style>html,body{margin:0;background:transparent}body{padding:2px}</style></head><body><div data-runvax-form="${key}"${color}></div><script src="/embed/form.js"></script><script src="/embed/frame.js"></script></body></html>`;
  return new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Security-Policy': 'frame-ancestors *', 'Referrer-Policy': 'no-referrer' } });
}
