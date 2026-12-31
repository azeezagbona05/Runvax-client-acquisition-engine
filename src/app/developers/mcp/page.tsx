import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { CALLS_PER_MINUTE, mcpConnectionsOn, resourceUrl } from '@/lib/mcp/config';
import { describe } from '@/lib/mcp/registry';
import { SCOPES } from '@/lib/mcp/scopes';
import { allTools } from '@/lib/mcp/tools';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Connect ChatGPT and Claude to RUNVAX', description: 'Use RUNVAX from ChatGPT, Claude and other MCP apps: how to connect, permissions, tools and troubleshooting.', alternates: { canonical: '/developers/mcp' } };

const h2 = { fontSize: 20, fontWeight: 700, margin: '36px 0 8px' } as const;
const pre = { background: '#0f172a', color: '#e2e8f0', padding: 14, borderRadius: 10, overflowX: 'auto', fontSize: 12.5, lineHeight: 1.55, margin: '14px 0' } as const;
const ul = { margin: '8px 0', paddingLeft: 22, listStyleType: 'disc' } as const, ol = { margin: '8px 0', paddingLeft: 22, listStyleType: 'decimal' } as const;
const link = { color: '#6d28d9' } as const;

const ASK = ['Find 50 real estate developers in Abuja and save them in my CRM.', 'Which of these have no website? Put them in a lead list called Abuja websites.', 'Who runs this business, and how can I reach them?', 'How is my sales pipeline doing, and what is stuck?', 'Which tasks are overdue, and for which customers?', 'Prepare me for my call with Ada Okafor.', 'Add these five people as leads, and tell me which ones we already had.', 'Turn the Brightline lead into an opportunity worth 5,000, closing at the end of March.', 'Remind me on Friday to call Chidi about the quote.'];
const FIX: [string, string][] = [
  ['It asks you to sign in again', 'The connection was removed, went 60 days unused, or your password was reset. Connect again.'],
  ['A tool is missing, or “needs permission”', 'You did not tick that permission. Disconnect RUNVAX in the assistant, connect again and tick it.'],
  ['“Your role does not allow this”', 'Your role in that organization is too low. Ask an owner or admin.'],
  ['“Several organizations are connected”', 'Tell the assistant which organization you mean.'],
  ['It found fewer businesses than you asked for', 'One search returns 40 at most. Ask it to continue in nearby areas; each new search counts towards your daily limit.'],
  ['A saved business is not in your leads', 'Businesses with no phone number are saved as a company only. Ask the assistant to find a contact, then add the lead.'],
  ['“Too many requests”', `Each connection may make ${CALLS_PER_MINUTE} calls a minute. Wait a moment.`],
  ['It says it saved something you cannot find', 'Check Settings → MCP Connections → Activity. It lists every call RUNVAX received; if the call is not there, it was never made.'],
];

/** Public documentation. The permissions and tools are read from the code that runs, so they cannot drift apart. */
export default function McpDocs() {
  if (!mcpConnectionsOn()) notFound();
  const url = resourceUrl(), tools = allTools();
  return (
    <div style={{ background: '#fff', minHeight: '100dvh' }}>
      <main style={{ maxWidth: 860, margin: '0 auto', padding: '56px 16px 96px', fontSize: 15, lineHeight: 1.6, color: '#1f2937' }}>
        <h1 style={{ fontSize: 30, fontWeight: 800, margin: 0 }}>RUNVAX in ChatGPT and Claude</h1>
        <p style={{ color: '#4b5563', margin: '10px 0' }}>Connect RUNVAX once, then ask your AI assistant to find new prospects, to look up and update your leads, customers, pipeline and tasks, to draft campaigns and read their results, to write articles, to look after conversations and appointments, to set up automations, or to check on your AI Workforce. It works with any app that supports the Model Context Protocol (MCP).</p>
        <pre style={pre}>{url}</pre>

        <h2 style={h2}>Connect ChatGPT</h2>
        <ol style={ol}><li>Open <strong>chatgpt.com/plugins</strong>, press the plus button and choose <strong>Add custom MCP server</strong>. Your workspace’s rules may limit who can do this.</li><li>Name it RUNVAX and paste the address above.</li><li>Choose OAuth, accept the notice and press <strong>Create as a plugin</strong>.</li><li>Sign in to RUNVAX, choose organizations and permissions, and press <strong>Allow</strong>.</li><li>In a new chat, type <strong>@</strong> and pick RUNVAX.</li></ol>
        <h2 style={h2}>Connect Claude</h2>
        <ol style={ol}><li>Open <strong>claude.ai/customize/connectors</strong>, press <strong>Add</strong> and choose <strong>Add custom connector</strong>. On Team and Enterprise plans an owner first adds it under Organization settings → Connectors.</li><li>Paste the address above and press <strong>Continue</strong>.</li><li>Choose OAuth, keep the suggested sign-in option and press <strong>Add</strong>.</li><li>Sign in to RUNVAX, choose organizations and permissions, and press <strong>Allow</strong>.</li><li>In a chat, turn it on under <strong>+ → Connectors</strong>.</li></ol>
        <p>For Claude Code, run this, then type <code>/mcp</code> to sign in:</p>
        <pre style={pre}>claude mcp add --transport http runvax {url}</pre>

        <h2 style={h2}>Things to ask</h2>
        <ul style={ul}>{ASK.map((a) => <li key={a}>“{a}”</li>)}</ul>

        <h2 style={h2}>Permissions</h2>
        <p>You choose these when you connect. Your own role in each organization still applies: an assistant can never do more than you can.</p>
        <ul style={ul}>{SCOPES.map((s) => <li key={s.id}><strong>{s.label}</strong> (<code>{s.id}</code>): {s.description}</li>)}</ul>

        <h2 style={h2}>Tools</h2>
        <p>Nothing here can delete records, launch a campaign, reply to a customer, or approve an article or an automated message. An automation can be drafted here, and switched on only if a person still approves each message to a customer. An article can only be published after a person approves it in RUNVAX. Booking, confirming, moving or cancelling an appointment emails the customer.</p>
        {tools.map((t) => { const d = describe(t); return (
          <details key={t.name} style={{ borderTop: '1px solid #e5e7eb', padding: '10px 0' }}>
            <summary style={{ cursor: 'pointer' }}><code style={{ fontWeight: 700 }}>{t.name}</code> <span style={{ color: '#6b7280', fontSize: 13 }}>v{t.version} · {t.scope ?? 'no permission needed'} · {t.minRole} role or above</span></summary>
            <p style={{ margin: '8px 0' }}>{t.description}</p>
            <strong style={{ fontSize: 13 }}>Input</strong><pre style={pre}>{JSON.stringify(d.inputSchema, null, 2)}</pre>
            <strong style={{ fontSize: 13 }}>Output</strong><pre style={pre}>{JSON.stringify(d.outputSchema, null, 2)}</pre>
          </details>); })}

        <h2 style={h2}>Security and privacy</h2>
        <ul style={ul}>
          <li>The assistant never sees your password. It receives access that lasts one hour and is renewed while you use it.</li>
          <li>Every call checks that you still belong to the organization, your current role and your permissions.</li>
          <li>What the assistant reads, including customer details, goes to its provider and follows that provider’s terms. Share only what you are comfortable with.</li>
          <li>Assistants can be misled by text a customer wrote. Read what it is about to change before you approve it, and avoid “always allow” for changes.</li>
          <li>Disconnect at any time in <Link href="/client-acquisition/settings/mcp" style={link}>Settings → MCP Connections</Link>. Owners and admins can remove a colleague’s access to their organization. Both take effect at once.</li>
        </ul>

        <h2 style={h2}>Troubleshooting</h2>
        <ul style={ul}>{FIX.map(([a, b]) => <li key={a}><strong>{a}.</strong> {b}</li>)}</ul>

        <h2 style={h2}>For developers</h2>
        <ul style={ul}>
          <li>Transport: Streamable HTTP, POST only, no sessions. Protocol 2026-07-28, and 2025-11-25 back to 2024-11-05 for clients that start with <code>initialize</code>.</li>
          <li>Sign-in: OAuth 2.1 authorization code with PKCE (S256), public clients. Start from the <code>WWW-Authenticate</code> header of a 401, or <code>/.well-known/oauth-protected-resource/api/mcp</code>. Identify your app with a Client ID Metadata Document or by dynamic registration.</li>
          <li>Refresh tokens work once: store the new one from every answer. An old one used again ends the connection.</li>
          <li>Tool errors come back as results with <code>isError: true</code> and a category in <code>_meta[&quot;runvax/error&quot;]</code>. A missing permission is a 403 with <code>insufficient_scope</code>.</li>
          <li><code>create_*</code> tools take an <code>idempotency_key</code>, remembered for 24 hours. The same request without a key is treated as a repeat for two minutes.</li>
          <li>Service status: <code>/api/mcp/health</code>. New optional fields may appear at any time; a breaking change gets a new tool name.</li>
        </ul>
      </main>
    </div>
  );
}
