/**
 * The code samples shown to developers for checking a RUNVAX webhook. They live here, not inside a page, so the tests can run
 * them (Node directly, PHP through the php binary when it is installed) against real signatures. A sample nobody ran is a guess.
 */
export const NODE_VERIFY = `const crypto = require('crypto');

// header: the X-RUNVAX-Signature header. rawBody: the request body exactly as received (a string or Buffer, not re-serialised JSON).
function verify(header, rawBody, secret) {
  const parts = String(header || '').split(',').map((p) => p.trim().split('='));
  const t = Number((parts.find((p) => p[0] === 't') || [])[1]);
  if (!(Math.abs(Date.now() / 1000 - t) <= 300)) return false; // missing, malformed or older than 5 minutes
  const want = crypto.createHmac('sha256', secret).update(t + '.' + rawBody).digest();
  return parts.some(([k, v]) => k === 'v1' && /^[0-9a-f]{64}$/.test(v || '') && crypto.timingSafeEqual(Buffer.from(v, 'hex'), want));
}`;

export const NODE_HANDLER = `// Express. express.raw keeps the body exactly as RUNVAX sent it, which is what the signature covers.
app.post('/api/runvax-webhook', express.raw({ type: 'application/json' }), (req, res) => {
  if (!verify(req.get('x-runvax-signature'), req.body, process.env.RUNVAX_WEBHOOK_SECRET)) return res.sendStatus(400);
  const event = JSON.parse(req.body.toString('utf8'));
  if (alreadyHandled(event.id)) return res.sendStatus(200); // a retry of something you already processed
  if (event.type === 'post.published' || event.type === 'post.updated') refetchArticle(event.data.post.slug);
  if (event.type === 'post.unpublished') removeArticle(event.data.post.slug);
  res.sendStatus(200); // answer quickly; do the slow work afterwards
});`;

export const PHP_VERIFY = `<?php
function runvax_verify(string $header, string $rawBody, string $secret, int $tolerance = 300): bool {
    $t = null; $sigs = [];
    foreach (explode(',', $header) as $part) {
        $kv = explode('=', trim($part), 2);
        if (count($kv) !== 2) continue;
        if ($kv[0] === 't') $t = $kv[1];
        if ($kv[0] === 'v1') $sigs[] = $kv[1];
    }
    if ($t === null || !ctype_digit($t) || abs(time() - (int) $t) > $tolerance) return false; // missing, malformed or too old
    $want = hash_hmac('sha256', $t . '.' . $rawBody, $secret);
    foreach ($sigs as $s) { if (hash_equals($want, $s)) return true; }
    return false;
}`;

export const PHP_HANDLER = `<?php
// The raw body, exactly as received, and the signature header.
$raw = file_get_contents('php://input');
$sig = $_SERVER['HTTP_X_RUNVAX_SIGNATURE'] ?? '';
if (!runvax_verify($sig, $raw, getenv('RUNVAX_WEBHOOK_SECRET'))) { http_response_code(400); exit; }
$event = json_decode($raw, true);
// Skip an event id you have already handled (RUNVAX retries use the same id), then do the work.
http_response_code(200);`;

export const EXAMPLE_EVENT = `{
  "id": "evt_8f3c1b6a2d94e7105b3a9c12",
  "type": "post.published",
  "createdAt": "2026-12-22T09:30:00.000Z",
  "organizationId": "org_…",
  "data": {
    "post": {
      "id": "…",
      "slug": "dental-implant-aftercare",
      "title": "Dental implant aftercare: the first week",
      "status": "published",
      "publishedAt": "2026-12-22T09:30:00.000Z",
      "updatedAt": "2026-12-22T09:30:00.000Z",
      "apiPath": "/api/v1/content/posts/dental-implant-aftercare"
    }
  }
}`;
