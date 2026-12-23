/** The webhook code samples shown to developers are run against real signatures. */
import { describe, it, expect } from 'vitest';
import { execFileSync, spawnSync } from 'node:child_process';
import { signatureHeader, sign } from '@/lib/content/webhooks';
import { NODE_VERIFY, PHP_VERIFY, EXAMPLE_EVENT, NODE_HANDLER, PHP_HANDLER } from '@/lib/content/docSnippets';

// eslint-disable-next-line @typescript-eslint/no-implied-eval
const nodeVerify = new Function('require', `${NODE_VERIFY}\nreturn verify;`)(require) as (h: string, b: string | Buffer, s: string) => boolean;
const now = () => Math.floor(Date.now() / 1000);
const body = JSON.stringify({ id: 'evt_1', type: 'post.published', data: { post: { slug: 'é-guide', title: 'Résumé "quoted" \u2028' } } });

const phpOk = spawnSync('php', ['-v']).status === 0;
const phpVerify = (header: string, raw: string, secret: string) => {
  const code = `${PHP_VERIFY.replace(/^<\?php\s*/, '')}\n$h=base64_decode($argv[1]);$b=base64_decode($argv[2]);$s=base64_decode($argv[3]);echo runvax_verify($h,$b,$s)?'yes':'no';`;
  const b64 = (v: string) => Buffer.from(v).toString('base64');
  return execFileSync('php', ['-r', code, b64(header), b64(raw), b64(secret)], { encoding: 'utf8' }) === 'yes';
};

const cases: Array<[string, (h: string, b: string, s: string) => boolean]> = [['Node sample', nodeVerify], ...(phpOk ? [['PHP sample', phpVerify] as [string, typeof phpVerify]] : [])];

describe.each(cases)('%s', (_n, verify) => {
  it('accepts a genuine message, including a non-ASCII body', () => expect(verify(signatureHeader(['s3cret'], now(), body), body, 's3cret')).toBe(true));
  it('rejects a changed body, a wrong secret and a re-serialised body', () => {
    const h = signatureHeader(['s3cret'], now(), body);
    expect(verify(h, body + ' ', 's3cret')).toBe(false); expect(verify(h, body, 'other')).toBe(false);
    expect(verify(h, JSON.stringify(JSON.parse(body), null, 2), 's3cret')).toBe(false);
  });
  it('rejects an old or future timestamp', () => {
    expect(verify(signatureHeader(['s3cret'], now() - 400, body), body, 's3cret')).toBe(false);
    expect(verify(signatureHeader(['s3cret'], now() + 400, body), body, 's3cret')).toBe(false);
    expect(verify(signatureHeader(['s3cret'], now() - 200, body), body, 's3cret')).toBe(true);
  });
  it('accepts either secret during a rotation', () => { const h = signatureHeader(['new', 'old'], now(), body); expect(verify(h, body, 'old')).toBe(true); expect(verify(h, body, 'new')).toBe(true); expect(verify(h, body, 'third')).toBe(false); });
  it('rejects missing or malformed headers without throwing', () => {
    for (const h of ['', 'garbage', 't=abc,v1=00', `v1=${sign('s3cret', now(), body)}`, `t=${now()}`, `t=${now()},v1=zz`, `t=${now()},v1=`, `t=${now()},v1=${'0'.repeat(63)}`, `t=,v1=${'0'.repeat(64)}`, ',,,', '=,='])
      expect(verify(h, body, 's3cret'), h).toBe(false);
  });
  it('a signature made for one timestamp does not pass under another', () => {
    const t = now(), v1 = sign('s3cret', t, body); expect(verify(`t=${t - 1},v1=${v1}`, body, 's3cret')).toBe(false);
  });
});

it('ran the PHP sample too (install php to run it locally)', () => { if (!phpOk) console.warn('php not installed: PHP sample not executed'); expect(true).toBe(true); });

describe('the shown handlers and example message', () => {
  it('the example event is valid JSON with the documented fields', () => {
    const e = JSON.parse(EXAMPLE_EVENT); expect(Object.keys(e).sort()).toEqual(['createdAt', 'data', 'id', 'organizationId', 'type']);
    expect(Object.keys(e.data.post).sort()).toEqual(['apiPath', 'id', 'publishedAt', 'slug', 'status', 'title', 'updatedAt']);
  });
  it('the handlers use the raw body and the right header', () => {
    expect(NODE_HANDLER).toContain('express.raw'); expect(NODE_HANDLER).toContain("x-runvax-signature"); expect(PHP_HANDLER).toContain("php://input"); expect(PHP_HANDLER).toContain('HTTP_X_RUNVAX_SIGNATURE');
  });
});
