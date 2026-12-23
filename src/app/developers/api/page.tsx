import type { Metadata } from 'next';
import Link from 'next/link';
import { SCOPES } from '@/lib/api/scopes';
import { RATE_PER_MINUTE } from '@/lib/content/handler';

export const metadata: Metadata = {
  title: 'RUNVAX API documentation',
  description: 'Read your organization’s published articles from your own website with an organization API key.',
  alternates: { canonical: '/developers/api' },
};

const BASE = 'https://runvax.com/api/v1/content';
const pre = { background: '#0f172a', color: '#e2e8f0', padding: 14, borderRadius: 10, overflowX: 'auto', fontSize: 12.5, lineHeight: 1.55 } as const;
const h2 = { fontSize: 20, fontWeight: 700, margin: '36px 0 8px' } as const;

const JS = `// Server-side only (Node, Next.js route handler, etc). Never put the key in browser code.
const res = await fetch('${BASE}/posts?limit=10&sort=newest', {
  headers: { Authorization: \`Bearer \${process.env.RUNVAX_API_KEY}\` },
  next: { revalidate: 300 },
});
if (!res.ok) throw new Error((await res.json()).error.message);
const { data, meta } = await res.json();`;

const PHP = `<?php
// Server-side only. Keep the key in an environment variable or config file outside the web root.
$ch = curl_init('${BASE}/posts?limit=10');
curl_setopt_array($ch, [
  CURLOPT_RETURNTRANSFER => true,
  CURLOPT_HTTPHEADER => ['Authorization: Bearer ' . getenv('RUNVAX_API_KEY')],
  CURLOPT_TIMEOUT => 10,
]);
$body = curl_exec($ch);
$status = curl_getinfo($ch, CURLINFO_HTTP_CODE);
curl_close($ch);
$json = json_decode($body, true);
if ($status !== 200) { throw new Exception($json['error']['message'] ?? 'RUNVAX API error'); }
$posts = $json['data'];`;

const ENDPOINTS: [string, string][] = [
  ['GET /posts', 'Published articles. Query: page, limit (max 50), category, tag, q (search), from, to (dates), sort = newest | oldest | title.'],
  ['GET /posts/{slug}', 'One published article, with its HTML body.'],
  ['GET /posts/featured', 'Articles marked as featured.'],
  ['GET /posts/latest', 'The most recent published articles.'],
  ['GET /categories', 'Categories that have at least one published article.'],
  ['GET /tags', 'Tags that have at least one published article.'],
  ['GET /settings', 'Public facts a site needs (business name, page-size rules).'],
];

const ERRORS: [string, string, string][] = [
  ['400', 'invalid_request', 'A query parameter is malformed.'],
  ['401', 'invalid_api_key', 'The key is missing, unknown, revoked or expired.'],
  ['403', 'insufficient_scope', 'The key is valid but was not granted the permission this endpoint needs.'],
  ['404', 'not_found', 'No published article with that slug in your organization.'],
  ['405', 'method_not_allowed', 'The content API is read-only: use GET.'],
  ['429', 'rate_limited', 'Too many requests. Wait for the Retry-After seconds.'],
  ['500', 'server_error', 'Something went wrong on our side. Try again shortly.'],
];

export default function ApiDocs() {
  return (
    <div style={{ background: '#fff', minHeight: '100dvh' }}>
    <main style={{ maxWidth: 820, margin: '0 auto', padding: '40px 16px 80px', fontSize: 15, lineHeight: 1.6, color: '#1f2937' }}>
      <h1 style={{ fontSize: 30, fontWeight: 800, margin: 0 }}>RUNVAX API</h1>
      <p style={{ color: '#4b5563' }}>Version 1. Read your organization’s published articles from your own website or app. Base URL: <code>{BASE}</code></p>
      <p style={{ fontSize: 13, color: '#6b7280' }}>Manage keys in <Link href="/client-acquisition/settings/api-keys" style={{ color: '#6d28d9' }}>Settings → API Keys</Link> (owners and admins).</p>

      <h2 style={h2}>Authentication</h2>
      <p>Create a key in Settings → API Keys. Send it as a bearer token on every request:</p>
      <pre style={pre}>Authorization: Bearer rvx_live_…</pre>
      <p>You can also use the <code>X-API-Key</code> header. Keys in the URL are never accepted. A key belongs to one organization and can only read that organization’s data. The full key is shown once when you create or rotate it; RUNVAX stores only a hash. Keep it on your server: the API sends no CORS headers on purpose, so a browser on another site cannot use it.</p>

      <h2 style={h2}>Permissions (scopes)</h2>
      <p>Each key holds only the permissions you chose. A request needing a permission the key lacks gets <code>403 insufficient_scope</code>. Keys can also have an expiry date, and can be rotated or revoked at any time; both take effect on the next request.</p>
      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 14 }}>
        <tbody>{SCOPES.map((s) => (
          <tr key={s.id} style={{ borderTop: '1px solid #e5e7eb' }}>
            <td style={{ padding: '6px 8px' }}><code>{s.id}</code></td>
            <td style={{ padding: '6px 8px', color: s.available ? '#1f2937' : '#9ca3af' }}>{s.available ? s.description : 'Planned. Not available yet, so it cannot be granted.'}</td>
          </tr>
        ))}</tbody>
      </table>

      <h2 style={h2}>Endpoints</h2>
      <p>All endpoints need the <code>content:read</code> permission and serve only articles that are published and whose publish time has passed. Drafts, scheduled and archived articles and internal notes are never returned.</p>
      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 14 }}>
        <tbody>{ENDPOINTS.map(([e, d]) => (
          <tr key={e} style={{ borderTop: '1px solid #e5e7eb' }}><td style={{ padding: '6px 8px', whiteSpace: 'nowrap' }}><code>{e}</code></td><td style={{ padding: '6px 8px' }}>{d}</td></tr>
        ))}</tbody>
      </table>
      <p>List responses look like <code>{'{ "data": [...], "meta": { "page", "limit", "total", "total_pages", "next_page", "prev_page" } }'}</code>. Responses carry an <code>ETag</code>; send it back as <code>If-None-Match</code> to get <code>304</code> when nothing changed.</p>

      <h2 style={h2}>Examples</h2>
      <h3 style={{ fontSize: 15, margin: '12px 0 6px' }}>JavaScript (server-side fetch)</h3>
      <pre style={pre}>{JS}</pre>
      <h3 style={{ fontSize: 15, margin: '16px 0 6px' }}>PHP (cURL)</h3>
      <pre style={pre}>{PHP}</pre>

      <h2 style={h2}>Errors</h2>
      <p>Errors are JSON: <code>{'{ "error": { "code": "…", "message": "…" } }'}</code></p>
      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 14 }}>
        <tbody>{ERRORS.map(([s, c, m]) => (
          <tr key={c} style={{ borderTop: '1px solid #e5e7eb' }}><td style={{ padding: '6px 8px' }}>{s}</td><td style={{ padding: '6px 8px' }}><code>{c}</code></td><td style={{ padding: '6px 8px' }}>{m}</td></tr>
        ))}</tbody>
      </table>

      <h2 style={h2}>Usage limits</h2>
      <p>{RATE_PER_MINUTE} requests per minute for each key. Over the limit you get <code>429</code> with a <code>Retry-After</code> header; <code>X-RateLimit-Limit</code> and <code>X-RateLimit-Remaining</code> are sent on every response. Cache responses on your server rather than calling on every page view. Every request is logged against the key (method, path, status, time) and visible to your admins; the key itself is never logged.</p>

      <h2 style={h2}>What is coming</h2>
      <p>Leads, contacts, appointments and agent execution are planned. Their permissions are listed above but cannot be granted until the endpoints exist and have been reviewed.</p>
    </main>
    </div>
  );
}
