// Classifies every Next.js route handler by the guard it applies. Shared by route-inventory.mjs and tests/security/route-guards.test.ts.
import fs from 'node:fs';
import path from 'node:path';

// Growth routes go through adminRoute() in src/lib/growth/api.ts, which calls requireAdmin() before the handler runs.
const GROWTH_ADMIN = String.raw`from '@\/lib\/growth\/api'[\s\S]*\badminRoute\(`;

export const GUARDS = {
  user: new RegExp(String.raw`requireOrg|crmRoute|salesRoute|portalRoute|portalUser|studioRoute|listContext|requireVerifiedUser|requireUser|requireCampaignUser|requireCampaignSender|requireCrm|requireFeature|requireAcquisitionAccess|requireContentAccess|requireActivityAccess|getServerSession|getToken\(|checkAndIncrementAI|checkAndIncrementSearch|` + GROWTH_ADMIN),
  admin: new RegExp(String.raw`requireAdmin|isAdminSession|adminTokenValid|requireAcquisitionAccess|` + GROWTH_ADMIN),
  cron: /guardCron/,
  signature: /verifyWebhookSignature|signatureOk|timingSafeEqual|verifyMcpToken|x-hub-signature/i,
};

/** Routes that are public ON PURPOSE. Every entry needs a reason; a new unguarded route must be added here deliberately. */
export const PUBLIC_ALLOWLIST = [
  [/^src\/app\/api\/health\//, 'uptime check: answers only ok/not ok; job details need the cron secret'],
  [/^src\/app\/api\/v1\/connect\//, 'connected websites report results: hashed per-organization key with the content:report scope (contentEndpoint)'],
  [/^src\/app\/api\/public\/blog\//, 'public blog feed: published articles only, organization from an opt-in public site ID, rate limited'],
  [/^src\/app\/api\/auth\//, 'NextAuth + registration / verification / password-reset flows'],
  [/^src\/app\/api\/admin-auth\//, 'admin sign-in code flow (checks its own credentials)'],
  [/^src\/app\/api\/finder\/geo/, 'public location lookup'],
  [/^src\/app\/api\/plans/, 'public pricing data'],
  [/^src\/app\/api\/public-stats/, 'public aggregate counters'],
  [/^src\/app\/api\/site-status/, 'public maintenance / banner state'],
  [/^src\/app\/api\/unsubscribe/, 'tokenised unsubscribe link'],
  [/^src\/app\/api\/oc\//, 'email open/click tracking pixels (tokenised)'],
  [/^src\/app\/api\/site-agent\//, 'public widget protocol (agent key in the URL)'],
  [/^src\/app\/api\/v1\/content\//, 'organization content API: read-only, authenticated by a hashed per-organization API key (contentEndpoint); the organization comes only from the key'],
  [/^src\/app\/api\/sales-enquiry\//, 'public "Talk to Sales" form on the website (rate limit, bot trap, validation; mails only our own sales address, stores nothing)'],
  [/^src\/app\/api\/forms\//, 'public website-form protocol (form key in the URL; feature flag, signed load token, rate limits, organization taken from the form row)'],
  [/^src\/app\/api\/agent-channel\//, 'Telegram webhook (secret in the URL/header)'],
  [/^src\/app\/api\/integrations\/telegram\/webhook\//, 'Telegram Bot Studio webhook (bot looked up on the server from the address; per-bot secret token checked in constant time; deliveries deduplicated by update_id)'],
  [/^src\/app\/api\/whatsapp\/webhook\//, 'WhatsApp webhook (verify token / signature)'],
  [/^src\/app\/api\/integrations\/whatsapp\/webhook\//, 'WhatsApp Bot Studio webhook (one URL for the RUNVAX Meta app: GET answers only for the verify token; POST needs Meta\'s HMAC signature over the raw body; the organization is found from the phone number id and checked against the account id, never taken from the request; every event is stored before it is worked and duplicates are dropped)'],
  [/^src\/app\/api\/payments\/verify/, 'checkout redirect; verifies with Paystack and applies nothing itself'],
  [/^src\/app\/api\/growth\/collect/, 'public analytics beacon'],
  [/^src\/app\/api\/.*\/callback\//, 'OAuth callback (state-checked)'],
  [/^src\/app\/api\/chat\//, 'public visitor chat endpoint (agent key)'],
  [/^src\/app\/api\/c\//, 'public landing-page enquiry form and event beacon (page address in the URL; same-origin, rate limited, checked against the published page)'],
  [/^src\/app\/api\/mcp\/health\//, 'uptime check for the MCP endpoint: answers only ok/not ok'],
  [/^src\/app\/api\/oauth\/register\//, 'OAuth client registration (RFC 7591): stores an app name and return addresses, grants nothing; rate limited per address'],
  [/^src\/app\/api\/oauth\/token\//, 'OAuth token endpoint: the one-time code with PKCE, or the refresh token, is the credential; rate limited'],
  [/^src\/app\/api\/oauth\/revoke\//, 'OAuth revocation (RFC 7009): the token is the credential; always answers 200'],
  [/^src\/app\/api\/book\//, 'public booking page and the customer\'s own signed appointment link (same-origin, rate limited; organization from the page address or the signed link, only published services and free times)'],
];

export function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? walk(p) : e.name === 'route.ts' || e.name === 'route.tsx' ? [p] : [];
  });
}

export function classify(root) {
  const api = path.join(root, 'src/app/api');
  return walk(api).map((f) => {
    const rel = path.relative(root, f);
    const src = fs.readFileSync(f, 'utf8');
    const methods = [...src.matchAll(/export\s+(?:async\s+)?function\s+(GET|POST|PUT|PATCH|DELETE)\b/g)].map((m) => m[1]);
    const tags = Object.entries(GUARDS).filter(([, re]) => re.test(src)).map(([k]) => k);
    const allow = PUBLIC_ALLOWLIST.find(([re]) => re.test(rel));
    return { route: rel, methods, guards: tags, publicReason: allow ? allow[1] : null };
  }).sort((a, b) => a.route.localeCompare(b.route));
}

/** Problems the tripwire fails on. */
export function violations(rows) {
  const out = [];
  for (const r of rows) {
    const isAdmin = /^src\/app\/api\/admin\//.test(r.route);
    const isCron = /^src\/app\/api\/cron\//.test(r.route);
    if (isAdmin && !r.guards.includes('admin')) out.push(`${r.route}: admin route without an admin guard`);
    else if (isCron && !r.guards.includes('cron')) out.push(`${r.route}: cron route without guardCron`);
    else if (!isAdmin && !isCron && !r.guards.length && !r.publicReason) out.push(`${r.route}: no guard and not on the public allowlist`);
  }
  return out;
}
