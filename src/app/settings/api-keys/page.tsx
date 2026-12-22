import type { Metadata } from 'next';
import ApiKeysPanel from '@/components/settings/ApiKeysPanel';

export const metadata: Metadata = { title: 'API keys', robots: { index: false } };

/** Where organization owners and admins make the keys their website uses to read published articles. */
export default function ApiKeysPage() {
  return (
    <main style={{ maxWidth: 900, margin: '0 auto', padding: '32px 16px 80px' }}>
      <h1 style={{ fontSize: 26, fontWeight: 800, margin: '0 0 16px' }}>API keys</h1>
      <ApiKeysPanel />
    </main>
  );
}
