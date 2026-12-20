/** The one list of campaign events. Shared by the browser, the public endpoint and the pixel mapping. */
export const EVENT_KINDS = ['page_viewed', 'form_viewed', 'form_submitted', 'cta_clicked', 'whatsapp_clicked', 'phone_clicked', 'email_clicked', 'appointment_requested', 'appointment_confirmed'] as const;
export type EventKind = (typeof EVENT_KINDS)[number];
/** What a visitor's browser may report. Submissions and appointment requests are recorded by the server when it accepts the form; a confirmation only ever comes from the business's own records. */
export const BROWSER_KINDS: readonly EventKind[] = ['page_viewed', 'form_viewed', 'cta_clicked', 'whatsapp_clicked', 'phone_clicked', 'email_clicked'];
export const isBrowserKind = (v: unknown): v is EventKind => typeof v === 'string' && (BROWSER_KINDS as readonly string[]).includes(v);
export const EVENT_ID_RE = /^[A-Za-z0-9_:-]{8,80}$/;
