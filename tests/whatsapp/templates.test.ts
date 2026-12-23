/** WhatsApp templates: what can be sent from RUNVAX, how blanks are checked and filled, the Graph shapes, and the webhook event parsing. */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { analyse, checkParams, render } from '@/lib/whatsapp/templates';
import { listTemplates, sendTemplate, setGraphTransport, type GraphRequest } from '@/lib/whatsapp/graph';
import { parsePayload } from '@/lib/whatsapp/inbox';

const ENV = { META_APP_ID: '1234567890', META_APP_SECRET: 'sekret_value_0123456789abcdef', META_GRAPH_VERSION: 'v99.0', META_EMBEDDED_SIGNUP_CONFIG_ID: '555000111' };
let saved: Record<string, string | undefined>; let seen: GraphRequest[];
beforeEach(() => { saved = {}; for (const k of Object.keys(ENV)) { saved[k] = process.env[k]; } Object.assign(process.env, ENV); seen = []; });
afterEach(() => { setGraphTransport(null); for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } });
const B = (text: string) => ({ type: 'BODY', text });

describe('what can be sent', () => {
  it('plain and numbered-blank templates are sendable', () => {
    expect(analyse('UTILITY', [B('We are open.')])).toMatchObject({ sendable: true, variableCount: 0 });
    expect(analyse('UTILITY', [B('Hi {{1}}, order {{2}} shipped.'), { type: 'FOOTER', text: 'x' }, { type: 'BUTTONS', buttons: [{ type: 'QUICK_REPLY' }, { type: 'URL', url: 'https://a.test' }, { type: 'PHONE_NUMBER' }] }])).toMatchObject({ sendable: true, variableCount: 2 });
  });
  it('refuses what is not supported yet, with a reason', () => {
    const no = (c: string | null, comps: unknown) => { const a = analyse(c, comps); expect(a.sendable).toBe(false); return a.reason; };
    expect(no('AUTHENTICATION', [B('Your code {{1}}')])).toMatch(/Authentication/);
    expect(no('MARKETING', [{ type: 'HEADER', format: 'IMAGE' }, B('x')])).toMatch(/image/);
    expect(no('UTILITY', [{ type: 'HEADER', format: 'TEXT', text: 'Hi {{1}}' }, B('x')])).toMatch(/header has a variable/);
    expect(no('UTILITY', [B('Hi {{name}}')])).toMatch(/named/);
    expect(no('UTILITY', [B('Hi {{1}} {{3}}')])).toMatch(/in order/);
    expect(no('UTILITY', [B('x'), { type: 'BUTTONS', buttons: [{ type: 'URL', url: 'https://a.test/{{1}}' }] }])).toMatch(/link with a variable/);
    expect(no('UTILITY', [B('x'), { type: 'BUTTONS', buttons: [{ type: 'OTP' }] }])).toMatch(/button type/);
    expect(no('UTILITY', [{ type: 'FOOTER', text: 'only footer' }])).toMatch(/no text body/);
    expect(no('UTILITY', null)).toMatch(/no text body/);
  });
});

describe('blanks', () => {
  it('needs exactly the right number of non-empty single-line values', () => {
    expect(checkParams(2, [' Ada ', '#42'])).toEqual(['Ada', '#42']);
    expect(checkParams(0, [])).toEqual([]);
    expect(() => checkParams(2, ['a'])).toThrow(/all 2 blanks/);
    expect(() => checkParams(0, ['a'])).toThrow(/no blanks/);
    expect(() => checkParams(1, ['  '])).toThrow(/empty/);
    expect(() => checkParams(1, ['a\nb'])).toThrow(/new lines/);
    expect(() => checkParams(1, ['a    b'])).toThrow(/runs of spaces/);
    expect(() => checkParams(1, ['x'.repeat(1001)])).toThrow(/too long/);
    expect(() => checkParams(1, [5 as unknown as string])).toThrow(/empty/);
  });
  it('fills the template text, and leaves a value containing braces alone', () => {
    expect(render('Hi {{1}}, order {{2}}.', ['Ada', '{{1}}'])).toBe('Hi Ada, order {{1}}.');
  });
});

describe('Graph shapes', () => {
  it('lists templates across pages, normalising and bounding what Meta returns', async () => {
    setGraphTransport(async (req) => { seen.push(req); return req.query?.after ? { status: 200, json: { data: [{ id: '2', name: 'b', language: 'en_US', status: 'rejected', rejected_reason: 'INVALID_FORMAT', components: [] }] } } : { status: 200, json: { data: [{ id: '1', name: 'a', language: 'en', category: 'UTILITY', status: 'APPROVED', rejected_reason: 'NONE', components: [B('hi')] }, { name: 5 }], paging: { cursors: { after: 'CUR' }, next: 'https://x' } } }; });
    const t = await listTemplates('EAAtoken0123456789012345678', '9001');
    expect(t.map((x) => [x.name, x.status, x.rejectedReason])).toEqual([['a', 'APPROVED', null], ['b', 'REJECTED', 'INVALID_FORMAT']]);
    expect(seen).toHaveLength(2); expect(seen[0]).toMatchObject({ method: 'GET', path: '9001/message_templates' }); expect(seen[1].query?.after).toBe('CUR');
  });
  it('sends a template with body parameters only when there are blanks, token in the header', async () => {
    setGraphTransport(async (req) => { seen.push(req); return { status: 200, json: { messages: [{ id: 'wamid.T1' }] } }; });
    expect(await sendTemplate('EAAtoken0123456789012345678', '777', '2348012345678', 'order_update', 'en', ['Ada', '#42'])).toEqual({ messageId: 'wamid.T1' });
    expect(seen[0].body).toMatchObject({ type: 'template', to: '2348012345678', template: { name: 'order_update', language: { code: 'en' }, components: [{ type: 'body', parameters: [{ type: 'text', text: 'Ada' }, { type: 'text', text: '#42' }] }] } });
    await sendTemplate('EAAtoken0123456789012345678', '777', '2348012345678', 'we_are_open', 'en', []);
    expect((seen[1].body as { template: Record<string, unknown> }).template.components).toBeUndefined();
    expect(JSON.stringify(seen[0])).toContain('token'); // carried as the request token, not in the query
    expect(seen[0].query).toBeUndefined();
  });
});

describe('template status events', () => {
  const hook = (value: Record<string, unknown>, time = 1) => ({ object: 'whatsapp_business_account', entry: [{ id: '9001001', time, changes: [{ field: 'message_template_status_update', value }] }] });
  it('becomes an account-level event keyed by content and time', () => {
    const a = parsePayload(hook({ event: 'APPROVED', message_template_id: 123456, message_template_name: 'order_update', message_template_language: 'en' }))!.items[0];
    expect(a).toMatchObject({ kind: 'template', phoneNumberId: 'waba:9001001', waId: null }); expect(a.skip).toBeUndefined();
    expect(a.slim).toMatchObject({ kind: 'template', wabaId: '9001001', event: 'APPROVED', templateId: '123456', name: 'order_update', language: 'en' });
    const same = parsePayload(hook({ event: 'APPROVED', message_template_id: 123456, message_template_name: 'order_update', message_template_language: 'en' }))!.items[0];
    const later = parsePayload(hook({ event: 'APPROVED', message_template_id: 123456, message_template_name: 'order_update', message_template_language: 'en' }, 2))!.items[0];
    expect(same.eventKey).toBe(a.eventKey); expect(later.eventKey).not.toBe(a.eventKey);
  });
  it('other template fields stay recorded but unhandled', () => {
    const i = parsePayload({ object: 'whatsapp_business_account', entry: [{ id: '9001001', changes: [{ field: 'message_template_quality_update', value: { x: 1 } }] }] })!.items[0];
    expect(i.kind).toBe('template'); expect(i.skip).toBeTruthy();
  });
});
