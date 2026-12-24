import { describe, it, expect, vi } from 'vitest';
import { NextRequest } from 'next/server';

const session = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('next-auth', () => ({ getServerSession: session.get }));
vi.mock('@/lib/auth', () => ({ authOptions: {} }));

import { assistantOf, engineOf, pageType, ratio } from '@/lib/growth/organicShared';
import { GET } from '@/app/api/growth/traffic/route';

describe('organic helpers', () => {
  it('names search engines, with a fallback for tagged links', () => {
    expect(engineOf('www.google.com')).toBe('Google'); expect(engineOf('google.co.uk')).toBe('Google');
    expect(engineOf('bing.com')).toBe('Bing'); expect(engineOf('search.brave.com')).toBe('Brave');
    expect(engineOf(null)).toMatch(/Unknown/);
  });
  it('names AI assistants from the referrer or utm_source', () => {
    expect(assistantOf('chatgpt.com')).toBe('ChatGPT'); expect(assistantOf(null, 'chatgpt.com')).toBe('ChatGPT');
    expect(assistantOf('gemini.google.com')).toBe('Gemini'); expect(assistantOf('perplexity.ai')).toBe('Perplexity');
    expect(assistantOf('unknown.ai')).toBe('Other assistant');
  });
  it('groups landing pages by kind', () => {
    expect(pageType('/')).toBe('Home'); expect(pageType('/blog')).toBe('Blog'); expect(pageType('/blog/x')).toBe('Blog');
    expect(pageType('/vs-clay')).toBe('Product and comparison pages'); expect(pageType('/ai-agents')).toBe('Product and comparison pages');
    expect(pageType('/auth/signup')).toBe('Other');
  });
  it('does not divide by zero', () => { expect(ratio(1, 0)).toBeNull(); expect(ratio(1, 4)).toBe(0.25); });
});

describe('admin only', () => {
  it('refuses signed-out and non-admin callers', async () => {
    const call = () => GET(new NextRequest('http://localhost/api/growth/traffic'));
    session.get.mockResolvedValue(null); expect((await call()).status).toBe(401);
    session.get.mockResolvedValue({ user: { id: 'u', email: 'someone@example.test' } }); expect((await call()).status).toBe(403);
  });
});
