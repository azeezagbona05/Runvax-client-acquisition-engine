/** Paid pricing is hidden, so the structured data on every page must not advertise a price. */
import { readFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';

const layout = readFileSync('src/app/layout.tsx', 'utf8') + readFileSync('src/components/SiteJsonLd.tsx', 'utf8');

describe('site structured data', () => {
  it('advertises no paid price', () => {
    expect(layout).not.toMatch(/\$\d|£\d|₦\d|NGN/);
    expect(layout.match(/price: '[^']*'/g)).toEqual(["price: '0'"]);
  });
});
