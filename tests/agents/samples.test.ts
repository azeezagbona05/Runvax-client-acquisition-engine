import { describe, expect, it } from 'vitest';
import { samplePrompts } from '@/lib/agents/samples';

describe('sample prompts', () => {
  it('gives receptionist and visibility their own examples within the input limit', () => {
    for (const t of ['receptionist', 'visibility'] as const) {
      const l = samplePrompts(t);
      expect(l.length).toBeGreaterThanOrEqual(4);
      for (const s of l) { expect(s.length).toBeGreaterThanOrEqual(40); expect(s.length).toBeLessThanOrEqual(1200); }
    }
    expect(samplePrompts('visibility')[0]).toMatch(/articles/);
  });
  it('falls back to the template example, then to general samples', () => {
    expect(samplePrompts('orders', 'my example')).toEqual(['my example']);
    expect(samplePrompts(null).length).toBeGreaterThan(0);
  });
});
