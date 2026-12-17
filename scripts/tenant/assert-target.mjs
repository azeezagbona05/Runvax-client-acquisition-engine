#!/usr/bin/env node
// Refuses to continue unless the DATABASE_URL in the environment is clearly NOT production. Use before any staging step:
//   DATABASE_URL=... node scripts/tenant/assert-target.mjs && DATABASE_URL=... node scripts/apply-v2-migration.js
// It prints host and database name only (never the user or password).
import fs from 'node:fs';

const url = process.env.DATABASE_URL ?? '';
let u; try { u = new URL(url); } catch { console.error('DATABASE_URL is missing or not a URL.'); process.exit(2); }
const host = u.hostname, db = u.pathname.slice(1);

// The production fingerprint is read from the repo's own .env files (which point at production), so it never has to be written down here.
const prod = new Set();
for (const f of ['.env', '.env.local']) {
  try { for (const l of fs.readFileSync(f, 'utf8').split('\n')) { const m = l.match(/^DATABASE_URL="?mysql:\/\/[^@]*@([^:/]+)(?::\d+)?\/([^?"\s]+)/); if (m) { prod.add(m[1]); prod.add(`${m[1]}/${m[2]}`); } } } catch { /* file absent */ }
}
console.log(`target host=${host} db=${db}`);
if (prod.has(host) || prod.has(`${host}/${db}`)) { console.error('REFUSED: this is the production database host. Staging work must use a separate server.'); process.exit(3); }
if (!/(staging|stage|rehearsal|test|127\.0\.0\.1|localhost)/i.test(`${host}/${db}`)) { console.error('REFUSED: the host or database name must say staging/rehearsal/test (or be local), so it cannot be mistaken for production.'); process.exit(4); }
console.log('OK: not production.');
