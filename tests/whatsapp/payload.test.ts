/** WhatsApp webhook payload parsing and the customer-service window rule: pure, no database. */
import { describe, it, expect } from 'vitest';
import { parsePayload, windowOpen, SERVICE_WINDOW_MS } from '@/lib/whatsapp/inbox';
import { parseWaExternalId, waExternalId } from '@/lib/whatsapp/crm';

const wrap = (value: unknown, field = 'messages', id = '1000001') => ({ object: 'whatsapp_business_account', entry: [{ id, changes: [{ field, value }] }] });
const meta = { display_phone_number: '15550100', phone_number_id: '9990001' };
const msg = (over: Record<string, unknown> = {}) => ({ from: '2348012345678', id: 'wamid.A', timestamp: '1700000000', type: 'text', text: { body: 'Hello' }, ...over });

describe('parsePayload', () => {
  it('rejects anything that is not a WhatsApp Business Account notification', () => {
    expect(parsePayload(null)).toBeNull(); expect(parsePayload({})).toBeNull(); expect(parsePayload({ object: 'page', entry: [] })).toBeNull(); expect(parsePayload({ object: 'whatsapp_business_account' })).toBeNull();
  });
  it('reads a text message with the profile name, timestamp and account', () => {
    const r = parsePayload(wrap({ metadata: meta, contacts: [{ wa_id: '2348012345678', profile: { name: 'Ada' } }], messages: [msg()] }))!;
    expect(r.wabaIds).toEqual(['1000001']); expect(r.items).toHaveLength(1);
    expect(r.items[0]).toMatchObject({ phoneNumberId: '9990001', eventKey: 'm:wamid.A', kind: 'message', waId: '2348012345678', slim: { kind: 'text', text: 'Hello', name: 'Ada', wabaId: '1000001', ts: 1_700_000_000_000 } });
  });
  it('uses the text of a quick-reply button and of an interactive reply', () => {
    const r = parsePayload(wrap({ metadata: meta, messages: [msg({ id: 'b', type: 'button', button: { text: 'Yes please' } }), msg({ id: 'i', type: 'interactive', interactive: { button_reply: { title: 'Book' } } }), msg({ id: 'l', type: 'interactive', interactive: { list_reply: { title: 'Option 2' } } })] }))!;
    expect(r.items.map((i) => (i.slim as { text?: string }).text)).toEqual(['Yes please', 'Book', 'Option 2']);
  });
  it('treats media as unsupported and does not answer reactions or system messages', () => {
    const r = parsePayload(wrap({ metadata: meta, messages: [msg({ id: 'p', type: 'image', image: { id: 'x' } }), msg({ id: 'r', type: 'reaction', reaction: { emoji: '👍' } }), msg({ id: 's', type: 'system' }), msg({ id: 'e', type: 'text', text: { body: '   ' } })] }))!;
    expect(r.items.map((i) => i.slim.kind)).toEqual(['unsupported', 'ignored', 'ignored', 'unsupported']);
    expect(r.items.filter((i) => i.skip).map((i) => i.eventKey)).toEqual(['m:r', 'm:s']);
  });
  it('skips messages without a usable sender or id', () => {
    expect(parsePayload(wrap({ metadata: meta, messages: [msg({ from: 'abc' }), msg({ id: '' }), msg({ from: undefined })] }))!.items).toHaveLength(0);
  });
  it('reads delivery reports with their error', () => {
    const r = parsePayload(wrap({ metadata: meta, statuses: [{ id: 'wamid.S', status: 'failed', timestamp: '1700000100', recipient_id: '2348012345678', errors: [{ code: 131047, title: 'Re-engagement message' }] }, { id: 'wamid.S', status: 'sent', timestamp: '1700000050', recipient_id: '2348012345678' }] }))!;
    expect(r.items.map((i) => i.eventKey)).toEqual(['s:wamid.S:failed', 's:wamid.S:sent']);
    expect(r.items[0].slim).toMatchObject({ kind: 'status', status: 'failed', errorCode: '131047', errorTitle: 'Re-engagement message' });
  });
  it('keeps account and other template notifications as skipped events, never dropping them', () => {
    const r = parsePayload(wrap({ event: 'x', message_template_name: 'x' }, 'message_template_quality_update'))!;
    expect(r.items).toHaveLength(1); expect(r.items[0]).toMatchObject({ kind: 'template', skip: 'not handled in this version', slim: { kind: 'account', field: 'message_template_quality_update', entryId: '1000001' } });
    expect(r.items[0].eventKey).toMatch(/^a:message_template_quality_update:[0-9a-f]{32}$/);
    expect(parsePayload(wrap({ event: 'x', message_template_name: 'x' }, 'message_template_quality_update'))!.items[0].eventKey).toBe(r.items[0].eventKey); // the same notification dedupes
    expect(parsePayload(wrap({ x: 1 }, 'account_update'))!.items[0]).toMatchObject({ kind: 'account', skip: 'not handled in this version' });
  });
  it('rejects a phone number id that is not numeric', () => {
    const r = parsePayload(wrap({ metadata: { phone_number_id: '1; DROP' }, messages: [msg()] }))!; expect(r.items.every((i) => i.kind !== 'message')).toBe(true);
  });
});

describe('customer-service window', () => {
  const now = 1_800_000_000_000;
  it('is open within 24 hours of the last customer message and closed after, or when there is none', () => {
    expect(windowOpen(new Date(now - 60_000), now)).toBe(true); expect(windowOpen(new Date(now - SERVICE_WINDOW_MS + 1000), now)).toBe(true);
    expect(windowOpen(new Date(now - SERVICE_WINDOW_MS), now)).toBe(false); expect(windowOpen(new Date(now - 30 * 3600_000), now)).toBe(false);
    expect(windowOpen(null, now)).toBe(false); expect(windowOpen(undefined, now)).toBe(false);
  });
});

describe('conversation id', () => {
  it('round-trips and rejects anything else', () => {
    const id = waExternalId('cmabcdefghij0123456789', '2348012345678'); expect(parseWaExternalId(id)).toEqual({ phoneRowId: 'cmabcdefghij0123456789', waId: '2348012345678' });
    expect(parseWaExternalId('tg:abcdefghijk:123')).toBeNull(); expect(parseWaExternalId('wa:short:123')).toBeNull(); expect(parseWaExternalId(null)).toBeNull(); expect(parseWaExternalId('wa:cmabcdefghij0123456789:12ab')).toBeNull();
  });
});

describe('coexistence events', () => {
  const echo = (over: Record<string, unknown> = {}) => parsePayload(wrap({ messaging_product: 'whatsapp', metadata: meta, message_echoes: [{ from: '15550100', to: '2348012345678', id: 'wamid.E1', timestamp: '1700000000', type: 'text', text: { body: 'Hi from the app' }, ...over }] }, 'smb_message_echoes'))!.items[0];
  it('a message sent from the Business app is an echo tied to the customer\'s phone, ordered with that customer\'s chat', () => {
    const i = echo(); expect(i).toMatchObject({ kind: 'echo', waId: '2348012345678', phoneNumberId: '9990001', eventKey: 'm:'.replace('m', 'e') + 'wamid.E1' }); expect(i.skip).toBeUndefined();
    expect(i.slim).toMatchObject({ kind: 'echo', text: 'Hi from the app', wamid: 'wamid.E1', waId: '2348012345678', wabaId: '1000001' });
  });
  it('is noted in words for other types, and skipped for edits, revokes and a customer with no phone number', () => {
    expect(echo({ type: 'image', text: undefined }).slim).toMatchObject({ kind: 'echo', text: 'Sent a image from the WhatsApp Business app' });
    for (const o of [{ type: 'revoke' }, { type: 'edit' }, { to: undefined, to_user_id: 'US.1' }, { to: 'not-a-number' }]) { const i = echo(o); expect(i.skip).toBeTruthy(); expect(i.slim.kind).toBe('ignored'); }
  });
  it('history and contact sync notifications are recorded without keeping their content', () => {
    for (const f of ['history', 'smb_app_state_sync']) { const i = parsePayload(wrap({ metadata: meta, history: [{ threads: [{ messages: [{ text: { body: 'SECRET CUSTOMER CHAT' } }] }] }] }, f))!.items[0]; expect(i).toMatchObject({ kind: 'account', skip: 'not handled in this version' }); expect(JSON.stringify(i)).not.toContain('SECRET CUSTOMER CHAT'); }
  });
  const upd = (v: Record<string, unknown>, time = 1) => parsePayload({ object: 'whatsapp_business_account', entry: [{ id: '1000001', time, changes: [{ field: 'account_update', value: v }] }] })!.items[0];
  it('a disconnect, offboarding or reconnect is an account event with its reason, keyed by content and time; other account updates stay unhandled', () => {
    const a = upd({ event: 'PARTNER_REMOVED', waba_info: { waba_id: '2000002' }, disconnection_info: { reason: 'COMPANION_INACTIVITY', initiated_by: 'SYSTEM' } });
    expect(a).toMatchObject({ kind: 'account', phoneNumberId: 'waba:2000002' }); expect(a.skip).toBeUndefined(); expect(a.slim).toEqual({ kind: 'account_event', wabaId: '2000002', event: 'PARTNER_REMOVED', reason: 'COMPANION_INACTIVITY' });
    expect(upd({ event: 'ACCOUNT_OFFBOARDED' }).slim).toEqual({ kind: 'account_event', wabaId: '1000001', event: 'ACCOUNT_OFFBOARDED', reason: null });
    expect(upd({ event: 'ACCOUNT_RECONNECTED' }, 1).eventKey).not.toBe(upd({ event: 'ACCOUNT_RECONNECTED' }, 2).eventKey);
    for (const e of ['PARTNER_ADDED', 'ACCOUNT_VIOLATION', 'DISABLED_UPDATE']) expect(upd({ event: e })).toMatchObject({ skip: 'not handled in this version' });
  });
});

