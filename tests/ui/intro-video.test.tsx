// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, act, cleanup } from '@testing-library/react';
import IntroVideo, { WatchDemo, VIDEOS_ENABLED } from '@/components/acq/IntroVideo';

const props = { id: 't1', title: 'Demo title', blurb: 'b', src: '/x.mp4', poster: '/x.jpg' };
beforeEach(() => localStorage.clear());
afterEach(() => cleanup());

// The demo videos are not in the deploy at the moment (VIDEOS_ENABLED = false): then nothing may open or offer to open.
describe.runIf(!VIDEOS_ENABLED)('IntroVideo while videos are switched off', () => {
  it('never opens and offers no button', async () => {
    vi.useFakeTimers();
    render(<><IntroVideo {...props} /><WatchDemo id="t1" /></>); await act(async () => { vi.advanceTimersByTime(900); });
    expect(screen.queryByRole('dialog')).toBeNull(); expect(screen.queryByText('Watch the demo')).toBeNull();
    vi.useRealTimers();
  });
});

describe.runIf(VIDEOS_ENABLED)('IntroVideo', () => {
  it('opens on the first visit only, and "Skip" remembers it', async () => {
    vi.useFakeTimers();
    const a = render(<IntroVideo {...props} />); await act(async () => { vi.advanceTimersByTime(900); });
    expect(screen.getByRole('dialog', { name: 'Demo title' })).toBeTruthy();
    fireEvent.click(screen.getByText('Skip for now')); expect(screen.queryByRole('dialog')).toBeNull();
    a.unmount(); render(<IntroVideo {...props} />); await act(async () => { vi.advanceTimersByTime(900); });
    expect(screen.queryByRole('dialog')).toBeNull();
    vi.useRealTimers();
  });
  it('the watch button reopens it after it was seen', async () => {
    localStorage.setItem('runvax_intro_seen_t1', '1');
    render(<><IntroVideo {...props} /><WatchDemo id="t1" /></>);
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(screen.getByText('Watch the demo')); expect(await screen.findByRole('dialog')).toBeTruthy();
  });
});
