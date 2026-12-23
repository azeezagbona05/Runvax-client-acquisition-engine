/**
 * WhatsApp media rules. RUNVAX does not store customers' files: an inbound file is recorded as details only (kind, type, name, Meta's media id) and fetched
 * from Meta on demand when a staff member opens it. A staff member can send an image or a document inside the service window.
 */
export type MediaKind = 'image' | 'video' | 'document' | 'audio' | 'sticker';
export interface MediaRef { kind: MediaKind; id: string; mime: string; filename?: string }

export const INBOUND_KINDS: readonly MediaKind[] = ['image', 'video', 'document', 'audio', 'sticker'];
/** Our own ceiling for what staff upload (Meta allows more for documents). */
export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024; // Meta's limit for images
export const MAX_DOWNLOAD_BYTES = 16 * 1024 * 1024;

const IMAGE = new Set(['image/jpeg', 'image/png']);
const DOC = new Set(['application/pdf', 'text/plain', 'application/msword', 'application/vnd.ms-excel', 'application/vnd.ms-powerpoint',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'application/vnd.openxmlformats-officedocument.presentationml.presentation']);
const OOXML = new Set(Array.from(DOC).filter((m) => m.startsWith('application/vnd.openxmlformats')));
const LEGACY_OFFICE = new Set(['application/msword', 'application/vnd.ms-excel', 'application/vnd.ms-powerpoint']);

/** The file name shown to people and sent to Meta: no path, no control characters, bounded. */
export function safeFilename(name: unknown, fallback = 'file'): string {
  const base = String(typeof name === 'string' ? name : '').split(/[\\/]/).pop() ?? '';
  const t = base.replace(/[\u0000-\u001f\u007f"<>|:*?]/g, '').replace(/\s+/g, ' ').trim().slice(0, 100);
  return t && t !== '.' && t !== '..' ? t : fallback;
}

const starts = (b: Uint8Array, sig: number[]) => sig.every((v, i) => b[i] === v);
/** Checks that what is uploaded really is the type it claims (the browser's label is not trusted). Returns a plain-sentence reason when it is refused. */
export function checkUpload(file: { bytes: Uint8Array; mime: string }): { kind: 'image' | 'document'; reason: null } | { kind: null; reason: string } {
  const { bytes, mime } = file;
  if (!bytes.length) return { kind: null, reason: 'That file is empty.' };
  if (IMAGE.has(mime)) {
    if (bytes.length > MAX_IMAGE_BYTES) return { kind: null, reason: 'Images can be up to 5 MB.' };
    const ok = mime === 'image/png' ? starts(bytes, [0x89, 0x50, 0x4e, 0x47]) : starts(bytes, [0xff, 0xd8, 0xff]);
    return ok ? { kind: 'image', reason: null } : { kind: null, reason: 'That file is not really a ' + (mime === 'image/png' ? 'PNG' : 'JPEG') + ' image.' };
  }
  if (DOC.has(mime)) {
    if (bytes.length > MAX_UPLOAD_BYTES) return { kind: null, reason: 'Files can be up to 10 MB.' };
    const ok = mime === 'application/pdf' ? starts(bytes, [0x25, 0x50, 0x44, 0x46])
      : OOXML.has(mime) ? starts(bytes, [0x50, 0x4b])
      : LEGACY_OFFICE.has(mime) ? starts(bytes, [0xd0, 0xcf, 0x11, 0xe0])
      : !bytes.subarray(0, 4096).includes(0); // plain text has no NUL bytes
    return ok ? { kind: 'document', reason: null } : { kind: null, reason: 'That file does not match its type.' };
  }
  return { kind: null, reason: 'WhatsApp accepts JPEG or PNG images, and PDF, Word, Excel, PowerPoint or text documents.' };
}

/** Only these are shown inside the page; everything else is offered as a download, so a customer's file can never run as a page. */
export const inlineOk = (mime: string) => mime === 'image/jpeg' || mime === 'image/png' || mime === 'image/webp';
/** A media type that is safe to put in a Content-Type header. */
export const safeMime = (m: unknown) => (typeof m === 'string' && /^[a-z0-9.+-]{1,40}\/[a-z0-9.+-]{1,80}$/i.test(m) ? m.toLowerCase() : 'application/octet-stream');

/** Where Meta serves media from. A URL that is not https on one of these hosts is never fetched, whatever a response says. */
const HOSTS = ['fbsbx.com', 'facebook.com', 'fbcdn.net', 'whatsapp.net', 'whatsapp.com'];
export function trustedMediaUrl(u: string): URL | null {
  try { const url = new URL(u); return url.protocol === 'https:' && !url.username && !url.password && HOSTS.some((h) => url.hostname === h || url.hostname.endsWith(`.${h}`)) ? url : null; } catch { return null; }
}
