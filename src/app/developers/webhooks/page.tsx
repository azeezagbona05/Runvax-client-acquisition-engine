import type { Metadata } from 'next';
import Link from 'next/link';
import { BACKOFF_MS, DISABLE_AFTER, EVENTS, MAX_ATTEMPTS, MAX_WEBHOOKS, SIGNATURE_TOLERANCE_S } from '@/lib/content/webhooks';
import { EXAMPLE_EVENT, NODE_HANDLER, NODE_VERIFY, PHP_HANDLER, PHP_VERIFY } from '@/lib/content/docSnippets';

export const metadata: Metadata = {
  title: 'RUNVAX webhooks',
  description: 'Get a signed message on your server when a RUNVAX article is published, updated or taken down, and how to check it is genuine.',
  alternates: { canonical: '/developers/webhooks' },
};

const pre = { background: '#0f172a', color: '#e2e8f0', padding: 14, borderRadius: 10, overflowX: 'auto', fontSize: 12.5, lineHeight: 1.55 } as const;
const h2 = { fontSize: 20, fontWeight: 700, margin: '36px 0 8px' } as const;
const cell = { padding: '6px 8px', borderTop: '1px solid #e5e7eb' } as const;
const mins = (ms: number) => (ms >= 3_600_000 ? `${ms / 3_600_000} h` : `${ms / 60_000} min`);
const WHEN: Record<string, string> = { 'post.published': 'An article became public (published now, or its scheduled time arrived).', 'post.updated': 'A published article was edited.', 'post.unpublished': 'A published article was taken down or archived.' };

export default function WebhookDocs() {
  return (
    <div style={{ background: '#fff', minHeight: '100dvh' }}>
      <main style={{ maxWidth: 820, margin: '0 auto', padding: '40px 16px 80px', fontSize: 15, lineHeight: 1.6, color: '#1f2937' }}>
        <h1 style={{ fontSize: 30, fontWeight: 800, margin: 0 }}>RUNVAX webhooks</h1>
        <p style={{ color: '#4b5563' }}>Instead of asking RUNVAX every few minutes whether something changed, give it an address on your server. It sends a signed message there when an article is published, edited or taken down. Then you fetch that article with the <Link href="/developers/api" style={{ color: '#6d28d9' }}>content API</Link>.</p>
        <p style={{ fontSize: 13, color: '#6b7280' }}>Webhooks are added in Content Studio → Publishing &amp; connect, by organization owners and admins. Up to {MAX_WEBHOOKS} per organization.</p>

        <h2 style={h2}>Events</h2>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 14 }}><tbody>
          {EVENTS.map((e) => <tr key={e}><td style={cell}><code>{e}</code></td><td style={cell}>{WHEN[e] ?? ''}</td></tr>)}
          <tr><td style={cell}><code>webhook.test</code></td><td style={cell}>Sent when you press “Send test”. It has no article.</td></tr>
        </tbody></table>
        <p>The message is deliberately thin: it says what changed and where to read it, never the article body. Your server then fetches the article with its API key, so the content is always the current, published version.</p>

        <h2 style={h2}>The message</h2>
        <pre style={pre}>{EXAMPLE_EVENT}</pre>
        <p>Every request is a <code>POST</code> with <code>Content-Type: application/json</code> and these headers:</p>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 14 }}><tbody>
          <tr><td style={cell}><code>X-RUNVAX-Signature</code></td><td style={cell}><code>t=&lt;unix seconds&gt;,v1=&lt;hex&gt;</code>. During a secret rotation there can be two <code>v1</code> values.</td></tr>
          <tr><td style={cell}><code>X-RUNVAX-Event</code></td><td style={cell}>The event type.</td></tr>
          <tr><td style={cell}><code>X-RUNVAX-Event-Id</code></td><td style={cell}>The same as <code>id</code> in the body. It does not change when RUNVAX retries, so use it to ignore repeats.</td></tr>
          <tr><td style={cell}><code>X-RUNVAX-Delivery-Attempt</code></td><td style={cell}>1 on the first try, 2 on the next, and so on.</td></tr>
        </tbody></table>

        <h2 style={h2}>Check every message</h2>
        <p>Anyone can send a request to your address, so only trust one whose signature matches. The signature is an HMAC-SHA256, with your signing secret as the key, of <code>t + &quot;.&quot; + raw body</code>, written as hex. Use the <strong>raw</strong> body bytes; parsing and re-serialising the JSON changes them. Reject a message whose <code>t</code> is more than {SIGNATURE_TOLERANCE_S / 60} minutes from your clock, so an old capture cannot be replayed. Compare in constant time, as below.</p>
        <h3 style={{ fontSize: 15, margin: '12px 0 6px' }}>Node.js</h3>
        <pre style={pre}>{NODE_VERIFY}</pre>
        <pre style={{ ...pre, marginTop: 10 }}>{NODE_HANDLER}</pre>
        <h3 style={{ fontSize: 15, margin: '16px 0 6px' }}>PHP</h3>
        <pre style={pre}>{PHP_VERIFY}</pre>
        <pre style={{ ...pre, marginTop: 10 }}>{PHP_HANDLER}</pre>
        <p style={{ fontSize: 13, color: '#6b7280' }}>Keep the signing secret on your server, in an environment variable. It is shown once when you add the webhook or rotate it. These samples are run against real signatures in RUNVAX’s own test suite.</p>

        <h2 style={h2}>Answering, retries and being switched off</h2>
        <ul style={{ paddingLeft: 20, listStyle: 'disc' }}>
          <li>Answer with any <code>2xx</code> within 8 seconds. Do the slow work after you have answered.</li>
          <li>Anything else (an error, a timeout, a redirect) counts as a failure. Redirects are not followed, so give the final address.</li>
          <li>RUNVAX tries up to {MAX_ATTEMPTS} times, waiting {BACKOFF_MS.map(mins).join(', ')} between attempts. After that the message is marked failed and an admin can send it again from the dashboard.</li>
          <li>After {DISABLE_AFTER} failed attempts in a row, or one <code>410 Gone</code>, the webhook is switched off and shows why. Turn it on again from the dashboard once your endpoint is fixed.</li>
          <li>Delivery is at least once. The same event can arrive twice, so ignore an event id you have already handled.</li>
          <li>Messages can arrive out of order after a retry. Treat the message as a nudge and fetch the article’s current state instead of trusting arrival order.</li>
        </ul>

        <h2 style={h2}>Requirements for your address</h2>
        <ul style={{ paddingLeft: 20, listStyle: 'disc' }}>
          <li>It must start with <code>https://</code> and use a public host name on the standard port. Addresses with a user name or password, <code>localhost</code>, private network addresses and internal names are refused.</li>
          <li>To try it from your own machine, use a tunnelling tool that gives you a public https address.</li>
        </ul>

        <h2 style={h2}>Rotating the secret</h2>
        <p>Rotate from the dashboard whenever a secret may have been exposed. The new secret is shown once. For 24 hours messages carry signatures for both the new and the previous secret, so you can switch your server over without missing anything. The sample above accepts either, because it passes if any <code>v1</code> value matches.</p>
      </main>
    </div>
  );
}
