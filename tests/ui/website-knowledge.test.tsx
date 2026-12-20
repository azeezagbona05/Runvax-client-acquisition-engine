// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import WebsiteKnowledge from '@/components/acq/agents/WebsiteKnowledge';
import { Manager } from '@/components/acq/agents/KnowledgePanel';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });
const json = (b: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(b), { status, headers: { 'content-type': 'application/json' } }));
const base = { source: { id: 's1', name: 'acme.com', status: 'ready', error: null, lastSuccessAt: null }, scanning: false, running: null, readiness: { state: 'ready', reasons: [], limitations: ['No prices were found, so the receptionist will not quote any.'], stats: { pages: 3, ok: 3, failed: 0, chunks: 9, facts: 4, conflicts: 1 } }, learned: { phone: [{ text: '020 7946 0958', subject: null, sourceUrl: 'https://acme.com/contact', origin: 'website', status: 'active', pages: 1 }] }, conflicts: [], problems: [], manual: [] };

function mock(over: Record<string, unknown>, calls: Array<{ url: string; body: unknown }> = []) {
  vi.stubGlobal('fetch', vi.fn((url: string, init?: RequestInit) => {
    const body = init?.body ? JSON.parse(String(init.body)) : undefined; calls.push({ url, body });
    if (url.endsWith('/site') && !init?.body) return json({ ...base, ...over });
    if (url.endsWith('/knowledge') && !init?.body) return json({ sources: [], discovery: true });
    return json({ ok: true });
  }));
  return calls;
}

describe('website review', () => {
  it('shows what it learned with its source, and the limits it found', async () => {
    mock({}); render(<WebsiteKnowledge id="s1" />);
    expect(await screen.findByText('020 7946 0958')).toBeTruthy(); expect(screen.getByText('from your website')).toBeTruthy();
    expect(screen.getByText(/No prices were found/)).toBeTruthy(); expect(screen.getByText(/Learned from 3 pages/)).toBeTruthy();
  });
  it('shows both versions of a disagreement and resolves with the one the owner picks', async () => {
    const calls = mock({ conflicts: [{ key: 'price:checkup', type: 'price', subject: 'Check-up', sides: [{ factId: 'm1', origin: 'manual', status: 'active', text: 'Check-up costs £45', sourceUrl: null, sourceName: 'Business details you entered' }, { factId: 'w1', origin: 'website', status: 'needs_review', text: 'Check-up costs £40', sourceUrl: 'https://acme.com/pricing', sourceName: 'acme.com' }] }] });
    render(<WebsiteKnowledge id="s1" />);
    expect(await screen.findByText(/Check-up costs £45/)).toBeTruthy(); expect(screen.getByText(/Check-up costs £40/)).toBeTruthy(); expect(screen.getByText(/acme.com\/pricing/)).toBeTruthy();
    fireEvent.click(screen.getAllByText('Use this')[1]);
    await waitFor(() => expect(calls.find((c) => c.url.endsWith('/facts'))?.body).toEqual({ action: 'resolve', key: 'price:checkup', keep: 'w1' }));
  });
  it('a failed first read says so plainly and offers documents or written instructions', async () => {
    mock({ source: { ...base.source, status: 'failed', error: 'The site blocks automated readers.' } }); render(<WebsiteKnowledge id="s1" />);
    expect(await screen.findByText(/could not learn from this website/i)).toBeTruthy(); expect(screen.getByText(/upload documents/i)).toBeTruthy(); expect(screen.getByText(/The site blocks/)).toBeTruthy();
  });
  it('shows progress while reading and asks the server to do a slice of the read', async () => {
    const calls = mock({ scanning: true, running: { discovered: 10, processed: 4, failed: 1 }, source: { ...base.source, status: 'scanning' } }); render(<WebsiteKnowledge id="s1" />);
    expect(await screen.findByText(/4 of 10 pages done, 1 could not be read/)).toBeTruthy();
    await waitFor(() => expect(calls.some((c) => (c.body as { action?: string } | undefined)?.action === 'run')).toBe(true));
  });
  it('lists pages that failed, with a way to skip them and to retry', async () => {
    const calls = mock({ problems: [{ id: 'p1', url: 'https://acme.com/old', status: 'failed', error: null, excluded: false }] }); render(<WebsiteKnowledge id="s1" />);
    fireEvent.click(await screen.findByText(/Pages that were skipped/)); fireEvent.click(await screen.findByText('Skip this page'));
    await waitFor(() => expect(calls.find((c) => (c.body as { action?: string } | undefined)?.action === 'exclude')?.body).toEqual({ action: 'exclude', pageId: 'p1' }));
    expect(screen.getByText('Retry failed pages')).toBeTruthy();
  });
  it('adds a detail of the owner\'s own and attaches the source it lives in', async () => {
    const onFactSource = vi.fn();
    vi.stubGlobal('fetch', vi.fn((url: string, init?: RequestInit) => (url.endsWith('/site') && !init?.body ? json(base) : url.endsWith('/facts') ? json({ ok: true, id: 'f1', sourceId: 'manualsrc' }, 201) : json({}))));
    render(<WebsiteKnowledge id="s1" onFactSource={onFactSource} />);
    fireEvent.click(await screen.findByText(/Add or correct a detail yourself/));
    fireEvent.change(screen.getByLabelText('The detail'), { target: { value: 'Mon-Fri 9-5' } }); fireEvent.click(screen.getByText('Add detail'));
    await waitFor(() => expect(onFactSource).toHaveBeenCalledWith('manualsrc'));
  });
});

describe('knowledge manager', () => {
  beforeEach(() => { vi.resetModules(); });
  it('offers the three ways to teach the receptionist, with the website recommended', async () => {
    mock({}); render(<Manager sources={[]} ids={[]} onChange={() => undefined} reload={() => undefined} close={() => undefined} />);
    expect(await screen.findByText(/Learn from my website/)).toBeTruthy(); expect(screen.getByText('Recommended')).toBeTruthy();
    expect(screen.getByText('Upload documents')).toBeTruthy(); expect(screen.getByText('Add business instructions')).toBeTruthy();
  });
});
