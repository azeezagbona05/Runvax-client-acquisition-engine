// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import DataDeletionPage from '@/app/data-deletion/page';

describe('data deletion page', () => {
  it('tells the truth: disconnecting is self-serve, deleting stored records is by email, and it links the privacy policy', () => {
    render(<DataDeletionPage />);
    expect(screen.getByRole('heading', { name: 'Data deletion' })).toBeTruthy();
    expect(document.body.textContent).toMatch(/Disconnecting does not by itself erase/);
    expect(screen.getAllByRole('link').some((a) => a.getAttribute('href')?.startsWith('mailto:info@runvax.com'))).toBe(true);
    expect(screen.getAllByRole('link').some((a) => a.getAttribute('href') === '/privacy')).toBe(true);
  });
});
