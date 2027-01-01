// @vitest-environment jsdom
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { liftNewYearCover, NEW_YEAR_ENDS, NEW_YEAR_SCRIPT, newYearWaiting } from '@/lib/newyear/gate';
import { numberBox } from '@/lib/newyear/scene';

const visit = (url = '/', ua = 'Mozilla/5.0 (Macintosh) Chrome/140 Safari/537.36', webdriver = false, from = '', type = 'navigate') => {
  liftNewYearCover();
  window.history.replaceState(null, '', url);
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(ua);
  Object.defineProperty(navigator, 'webdriver', { value: webdriver, configurable: true });
  vi.spyOn(document, 'referrer', 'get').mockReturnValue(from);
  Object.defineProperty(performance, 'getEntriesByType', { value: () => [{ type }], configurable: true });
  new Function(NEW_YEAR_SCRIPT)();
  return newYearWaiting();
};

describe('Welcome to 2027: who meets it', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date('2027-01-02T10:00:00Z')); });
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); window.history.replaceState(null, '', '/'); });

  it('plays every time the page is opened or refreshed', () => {
    expect(visit()).toBe(true);
    expect(visit()).toBe(true);
    expect(visit('/', undefined, false, 'https://www.google.com/')).toBe(true);
    expect(visit('/', undefined, false, `${location.origin}/blog`, 'reload')).toBe(true);
  });
  it('does not interrupt someone already looking around', () => {
    expect(visit('/', undefined, false, `${location.origin}/blog`)).toBe(false);
    expect(visit('/', undefined, false, '', 'back_forward')).toBe(false);
  });
  it('stops when January ends', () => {
    vi.setSystemTime(NEW_YEAR_ENDS);
    expect(visit()).toBe(false);
  });
  it('never stands in front of search engines, automation or a link to one section', () => {
    expect(visit('/', 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)')).toBe(false);
    expect(visit('/', undefined, true)).toBe(false);
    expect(visit('/#pricing')).toBe(false);
  });
  it('the preview address always plays it', () => {
    expect(visit('/?welcome=2027', undefined, false, `${location.origin}/blog`)).toBe(true);
    expect(visit('/?welcome=20270', undefined, false, `${location.origin}/blog`)).toBe(false);
  });
});

describe('Welcome to 2027: the number fits', () => {
  it.each([[1440, 900], [1920, 1080], [820, 1180], [390, 844], [320, 568], [844, 390]])('%i by %i', (w, h) => {
    const b = numberBox(w, h);
    expect(b.w).toBeLessThan((w / h) * 2 * 0.9);
    expect(b.cy + b.h / 2).toBeLessThan(0.75);           // room for the words above
    expect(b.cy - b.h / 2).toBeGreaterThan(-0.42);       // and below
    if (b.rows === 2) expect(((1 - b.cy - b.h / 2) / 2) * h).toBeGreaterThan(115);   // clear of the header on small phones
    expect(b.rows).toBe(w / h < 0.8 ? 2 : 1);
  });
});
