import { describe, it, expect } from 'vitest';
import { addTouch, channelOf, cleanPath, isBot, isPublicPage, readSourceCookie, writeSourceCookie } from '@/lib/growth/sources';

const own = 'runvax.com';

describe('channelOf', () => {
  it.each([
    ['https://www.google.com/', 'organic'],
    ['https://www.google.com.ng/search?q=x', 'organic'],
    ['https://www.bing.com/', 'organic'],
    ['https://gemini.google.com/app', 'ai'],
    ['https://chatgpt.com/', 'ai'],
    ['https://www.perplexity.ai/search', 'ai'],
    ['https://l.facebook.com/l.php', 'social'],
    ['https://t.co/abc', 'social'],
    ['https://mail.google.com/', 'email'],
    ['https://someblog.example/post', 'referral'],
    ['', 'direct'],
  ])('reads %s as %s', (ref, channel) => expect(channelOf(ref, {}, own)).toBe(channel));

  it('does not treat a click within the site, a Google sign-in or a checkout return as a new arrival', () => {
    for (const ref of ['https://runvax.com/blog', 'https://www.runvax.com/', 'https://accounts.google.com/o/oauth2', 'https://checkout.paystack.com/x']) {
      expect(channelOf(ref, {}, own)).toBeNull();
    }
  });

  it('lets campaign tags win over the referrer', () => {
    expect(channelOf('https://google.com', { medium: 'cpc' }, own)).toBe('paid');
    expect(channelOf('', { source: 'chatgpt.com' }, own)).toBe('ai');
    expect(channelOf('', { source: 'linkedin', medium: 'social' }, own)).toBe('social');
    expect(channelOf('', { medium: 'email' }, own)).toBe('email');
  });
});

describe('what gets counted', () => {
  it('counts RUNVAX marketing pages', () => {
    for (const p of ['/', '/blog', '/blog/how-to-find-clients', '/faq', '/vs-apollo', '/for-web-developers', '/web-design-clients-lagos', '/auth/signup']) {
      expect(isPublicPage(p)).toBe(true);
    }
  });
  it('never counts customer-hosted pages or the signed-in app', () => {
    for (const p of ['/a/key/post', '/demo/some-shop', '/chat/key', '/admin', '/growth', '/dashboard', '/client-acquisition/overview', '/api/search']) {
      expect(isPublicPage(p)).toBe(false);
    }
  });
  it('drops query strings, which can carry personal data', () => {
    expect(cleanPath('/auth/signup?email=a@b.com#x')).toBe('/auth/signup');
    expect(cleanPath('/blog/')).toBe('/blog');
    expect(cleanPath('https://evil.example')).toBeNull();
  });
  it('ignores bots and missing user agents', () => {
    expect(isBot('Mozilla/5.0 (compatible; Googlebot/2.1)')).toBe(true);
    expect(isBot(null)).toBe(true);
    expect(isBot('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Safari/604.1')).toBe(false);
  });
});

describe('the attribution cookie', () => {
  const now = Date.now();
  const first = { c: 'organic' as const, p: '/blog/a', t: now };

  it('keeps the first touch and does not let a direct visit erase the last source', () => {
    let c = addTouch(null, first);
    c = addTouch(c, { c: 'social', p: '/', t: now + 1 });
    c = addTouch(c, { c: 'direct', p: '/faq', t: now + 2 });
    expect([c.f.c, c.l.c]).toEqual(['organic', 'social']);
    expect(readSourceCookie(writeSourceCookie(c))).toMatchObject({ f: { c: 'organic' }, l: { c: 'social' } });
  });

  it('rejects a tampered, future or expired cookie', () => {
    const enc = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
    expect(readSourceCookie('not-json')).toBeNull();
    expect(readSourceCookie(enc({ f: { ...first, c: 'bogus' }, l: first }))).toBeNull();
    expect(readSourceCookie(enc({ f: { ...first, t: now + 3_600_000 }, l: first }))).toBeNull();
    expect(readSourceCookie(enc({ f: { ...first, t: now - 91 * 86_400_000 }, l: first }))).toBeNull();
  });
});
