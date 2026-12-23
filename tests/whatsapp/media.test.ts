/** WhatsApp media: what may be sent and opened, how inbound files and locations are read, the Graph shapes, and the safe download headers. */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { checkUpload, inlineOk, safeFilename, safeMime, trustedMediaUrl, MAX_IMAGE_BYTES } from '@/lib/whatsapp/media';
import { downloadMedia, getMediaInfo, sendMedia, setGraphTransport, setMediaDownloader, uploadMedia, type GraphRequest } from '@/lib/whatsapp/graph';
import { parsePayload } from '@/lib/whatsapp/inbox';

const ENV = { META_APP_ID: '1234567890', META_APP_SECRET: 'sekret_value_0123456789abcdef', META_GRAPH_VERSION: 'v99.0', META_EMBEDDED_SIGNUP_CONFIG_ID: '555000111' };
let saved: Record<string, string | undefined>; let seen: GraphRequest[];
beforeEach(() => { saved = {}; for (const k of Object.keys(ENV)) saved[k] = process.env[k]; Object.assign(process.env, ENV); seen = []; });
afterEach(() => { setGraphTransport(null); setMediaDownloader(null); for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } });
const bytes = (...b: number[]) => Uint8Array.from(b);
const PNG = bytes(0x89, 0x50, 0x4e, 0x47, 1, 2), JPG = bytes(0xff, 0xd8, 0xff, 1), PDF = bytes(0x25, 0x50, 0x44, 0x46, 1), ZIP = bytes(0x50, 0x4b, 3, 4), OLE = bytes(0xd0, 0xcf, 0x11, 0xe0, 1);

describe('uploads', () => {
  it('accepts a real image or document, judged by the file itself', () => {
    expect(checkUpload({ bytes: PNG, mime: 'image/png' })).toEqual({ kind: 'image', reason: null });
    expect(checkUpload({ bytes: JPG, mime: 'image/jpeg' })).toEqual({ kind: 'image', reason: null });
    expect(checkUpload({ bytes: PDF, mime: 'application/pdf' }).kind).toBe('document');
    expect(checkUpload({ bytes: ZIP, mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }).kind).toBe('document');
    expect(checkUpload({ bytes: OLE, mime: 'application/msword' }).kind).toBe('document');
    expect(checkUpload({ bytes: new TextEncoder().encode('hello'), mime: 'text/plain' }).kind).toBe('document');
  });
  it('refuses a mislabelled, oversized, empty or unsupported file', () => {
    expect(checkUpload({ bytes: PDF, mime: 'image/png' }).reason).toMatch(/not really a PNG/);
    expect(checkUpload({ bytes: PNG, mime: 'image/jpeg' }).reason).toMatch(/not really a JPEG/);
    expect(checkUpload({ bytes: PNG, mime: 'application/pdf' }).reason).toMatch(/does not match/);
    expect(checkUpload({ bytes: bytes(0x25, 0x50, 0x44, 0x46, 0, 1), mime: 'text/plain' }).reason).toMatch(/does not match/);
    expect(checkUpload({ bytes: new Uint8Array(0), mime: 'image/png' }).reason).toMatch(/empty/);
    const big = new Uint8Array(MAX_IMAGE_BYTES + 1); big.set(PNG); expect(checkUpload({ bytes: big, mime: 'image/png' }).reason).toMatch(/5 MB/);
    const bigDoc = new Uint8Array(10 * 1024 * 1024 + 1); bigDoc.set(PDF); expect(checkUpload({ bytes: bigDoc, mime: 'application/pdf' }).reason).toMatch(/10 MB/);
    for (const m of ['image/svg+xml', 'text/html', 'application/x-msdownload', 'video/mp4', '']) expect(checkUpload({ bytes: PNG, mime: m }).kind).toBeNull();
  });
  it('cleans file names and media types', () => {
    expect(safeFilename('../../etc/passwd')).toBe('passwd'); expect(safeFilename('C:\\x\\a"b<c>.pdf')).toBe('abc.pdf');
    expect(safeFilename('a\u0000b\n.pdf')).toBe('ab.pdf'); expect(safeFilename('   ')).toBe('file'); expect(safeFilename('..', 'doc')).toBe('doc'); expect(safeFilename('x'.repeat(300)).length).toBe(100);
    expect(safeMime('IMAGE/PNG')).toBe('image/png'); expect(safeMime('text/html; charset=x')).toBe('application/octet-stream'); expect(safeMime('<script>')).toBe('application/octet-stream'); expect(safeMime(undefined)).toBe('application/octet-stream');
  });
  it('only plain images may display inside the page', () => {
    for (const m of ['image/jpeg', 'image/png', 'image/webp']) expect(inlineOk(m)).toBe(true);
    for (const m of ['image/svg+xml', 'text/html', 'application/pdf', 'application/octet-stream', 'video/mp4']) expect(inlineOk(m)).toBe(false);
  });
});

describe('where files may be fetched from', () => {
  it('is https on Meta hosts only', () => {
    for (const u of ['https://lookaside.fbsbx.com/whatsapp_business/attachments/?mid=1', 'https://scontent.xx.fbcdn.net/a', 'https://mmg.whatsapp.net/a', 'https://graph.facebook.com/v1/x']) expect(trustedMediaUrl(u)).not.toBeNull();
    for (const u of ['http://lookaside.fbsbx.com/a', 'https://evilfbsbx.com/a', 'https://fbsbx.com.evil.test/a', 'https://user:pw@lookaside.fbsbx.com/a', 'https://127.0.0.1/a', 'https://169.254.169.254/latest', 'file:///etc/passwd', 'not a url', 'https://example.com/a']) expect(trustedMediaUrl(u)).toBeNull();
  });
});

describe('inbound files and locations', () => {
  const hook = (m: Record<string, unknown>) => parsePayload({ object: 'whatsapp_business_account', entry: [{ id: '1000001', changes: [{ field: 'messages', value: { metadata: { phone_number_id: '9990001' }, contacts: [], messages: [{ from: '2348012345678', id: 'wamid.M1', timestamp: '1700000000', ...m }] } }] }] })!.items[0];
  it('an image with a caption is what the customer said, with the file noted', () => {
    expect(hook({ type: 'image', image: { id: '1234567', mime_type: 'image/jpeg', caption: 'Is this covered?' } }).slim).toMatchObject({ kind: 'text', text: 'Is this covered?', media: { kind: 'image', id: '1234567', mime: 'image/jpeg' } });
  });
  it('a file with no caption is unsupported text-wise but keeps its details; a document keeps a clean file name', () => {
    const i = hook({ type: 'document', document: { id: '7654321', mime_type: 'application/pdf', filename: '../x/Quote "1".pdf' } }).slim as { kind: string; media?: { filename?: string; kind: string } };
    expect(i.kind).toBe('unsupported'); expect(i.media).toMatchObject({ kind: 'document', filename: 'Quote 1.pdf' });
    expect(hook({ type: 'audio', audio: { id: '1111111', mime_type: 'audio/ogg' } }).slim).toMatchObject({ kind: 'unsupported', media: { kind: 'audio' } });
    expect(hook({ type: 'sticker', sticker: { id: '2222222', mime_type: 'image/webp', caption: 'ignored' } }).slim).toMatchObject({ kind: 'unsupported', media: { kind: 'sticker' } });
  });
  it('ignores a media id that is not a number, and never takes a media type from a hostile value', () => {
    expect((hook({ type: 'image', image: { id: '../1', mime_type: 'image/png' } }).slim as { media?: unknown }).media).toBeUndefined();
    expect((hook({ type: 'image', image: { id: '1234567', mime_type: 'text/html; <script>' } }).slim as { media: { mime: string } }).media.mime).toBe('application/octet-stream');
  });
  it('a shared location becomes a plain sentence for the agent', () => {
    expect(hook({ type: 'location', location: { latitude: 6.5244, longitude: 3.3792, name: 'Home', address: '1 Main St' } }).slim).toMatchObject({ kind: 'text', text: 'Shared a location: Home, 1 Main St (6.52440, 3.37920)' });
    expect(hook({ type: 'location', location: { latitude: 'x', longitude: 3 } }).slim.kind).toBe('unsupported');
  });
});

describe('Graph shapes', () => {
  it('asks Meta where a file is, and refuses an answer with no address', async () => {
    setGraphTransport(async (r) => { seen.push(r); return r.path === '1234567' ? { status: 200, json: { url: 'https://lookaside.fbsbx.com/x', mime_type: 'image/png', file_size: '99' } } : { status: 200, json: {} }; });
    expect(await getMediaInfo('EAAtoken0123456789012345678', '1234567')).toEqual({ url: 'https://lookaside.fbsbx.com/x', mime: 'image/png', size: 99 });
    await expect(getMediaInfo('EAAtoken0123456789012345678', '7')).rejects.toThrow(/no longer has/);
  });
  it('opens a file only from a Meta address, with the token, and reports a refusal or an empty answer', async () => {
    const calls: string[] = []; setMediaDownloader(async (u, t) => { calls.push(`${u.hostname}|${t.slice(0, 3)}`); return { status: 200, bytes: PNG }; });
    expect(await downloadMedia('EAAtoken0123456789012345678', 'https://lookaside.fbsbx.com/a')).toEqual(PNG); expect(calls).toEqual(['lookaside.fbsbx.com|EAA']);
    await expect(downloadMedia('EAAtoken0123456789012345678', 'https://evil.example/a')).rejects.toThrow(/not recognised/); expect(calls).toHaveLength(1);
    setMediaDownloader(async () => ({ status: 413, bytes: new Uint8Array() })); await expect(downloadMedia('EAAtoken0123456789012345678', 'https://lookaside.fbsbx.com/a')).rejects.toThrow(/too large/);
    setMediaDownloader(async () => ({ status: 401, bytes: new Uint8Array() })); await expect(downloadMedia('EAAtoken0123456789012345678', 'https://lookaside.fbsbx.com/a')).rejects.toMatchObject({ kind: 'auth' });
    setMediaDownloader(async () => ({ status: 200, bytes: new Uint8Array() })); await expect(downloadMedia('EAAtoken0123456789012345678', 'https://lookaside.fbsbx.com/a')).rejects.toThrow(/did not return/);
  });
  it('uploads as a form with the file and sends an image or document by id', async () => {
    setGraphTransport(async (r) => { seen.push(r); return r.path.endsWith('/media') ? { status: 200, json: { id: '4242424' } } : { status: 200, json: { messages: [{ id: 'wamid.X' }] } }; });
    expect(await uploadMedia('EAAtoken0123456789012345678', '777', { bytes: PNG, mime: 'image/png', filename: 'a.png' })).toBe('4242424');
    expect(seen[0]).toMatchObject({ method: 'POST', path: '777/media', body: { messaging_product: 'whatsapp', type: 'image/png' }, file: { mime: 'image/png', filename: 'a.png' } });
    await sendMedia('EAAtoken0123456789012345678', '777', '2348012345678', 'image', '4242424', { caption: 'Hi', filename: 'ignored.png' });
    expect(seen[1].body).toMatchObject({ type: 'image', image: { id: '4242424', caption: 'Hi' } }); expect((seen[1].body as { image: Record<string, unknown> }).image.filename).toBeUndefined();
    await sendMedia('EAAtoken0123456789012345678', '777', '2348012345678', 'document', '4242424', { filename: 'Quote.pdf' });
    expect(seen[2].body).toMatchObject({ type: 'document', document: { id: '4242424', filename: 'Quote.pdf' } });
  });
});

describe('opening a file: the response is always safe', () => {
  const run = async (file: { bytes: Uint8Array; mime: string; filename: string; inline: boolean }) => {
    vi.resetModules(); process.env.CRM_CORE = '1';
    vi.doMock('@/lib/org/context', () => ({ requireOrg: async () => ({ ok: true, ctx: { orgId: 'o', userId: 'u', role: 'agent' } }) }));
    vi.doMock('@/lib/crm/core/conversations', () => ({ conversationMedia: async () => file }));
    const { GET } = await import('@/app/api/crm-core/conversations/[id]/media/[messageId]/route');
    return GET(new NextRequest('http://localhost/x'), { params: { id: 'c', messageId: 'm' } });
  };
  it('shows a plain image inline but never lets anything run as a page', async () => {
    const img = await run({ bytes: PNG, mime: 'image/png', filename: 'a.png', inline: true });
    expect(img.headers.get('content-disposition')).toMatch(/^inline;/); expect(img.headers.get('x-content-type-options')).toBe('nosniff'); expect(img.headers.get('content-security-policy')).toContain('sandbox'); expect(img.headers.get('cache-control')).toContain('no-store');
    const html = await run({ bytes: new TextEncoder().encode('<script>alert(1)</script>'), mime: 'text/html', filename: 'x"; .html', inline: false });
    expect(html.headers.get('content-disposition')).toMatch(/^attachment;/); expect(html.headers.get('content-disposition')).not.toContain('"'); expect(html.headers.get('x-content-type-options')).toBe('nosniff');
  });
});
