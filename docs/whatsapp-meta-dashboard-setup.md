# WhatsApp: Meta dashboard setup (partial, Phase 3)

Status key: **Verified** = read in Meta's docs on 2026-12-23. **Unverified** = our best reading; confirm in the dashboard. **Needs Meta approval** = cannot be done in code.
Nothing here has been run against live Meta. Local testing uses the built-in fake (`WHATSAPP_FAKE_META=1`).

## 1. What the owner must do in Meta (cannot be coded)
1. Create ONE Meta app (type: Business) owned by RUNVAX's verified Meta Business portfolio. Customers never create an app.
2. Complete Business Verification and register as a **Tech Provider**. *Needs Meta approval.*
3. Request advanced access for `whatsapp_business_management` and `whatsapp_business_messaging` via App Review. *Needs Meta approval.*
4. Add the **WhatsApp** product and **Facebook Login for Business**.
5. Create an Embedded Signup **configuration** (Facebook Login for Business > Configurations) and copy its id into `META_EMBEDDED_SIGNUP_CONFIG_ID`.

## 2. Facebook Login for Business > Settings (Verified)
Set all of these to **Yes**: Client OAuth login, Web OAuth login, Enforce HTTPS, Embedded Browser OAuth Login, Strict Mode for redirect URIs, Login with the JavaScript SDK.
Put the RUNVAX domain in BOTH "Allowed domains for the JavaScript SDK" and "Valid OAuth redirect URIs". HTTPS only.

## 3. Webhook (WhatsApp > Configuration)
- Callback URL: `https://<your-domain>/api/integrations/whatsapp/webhook`
- Verify token: the value of `META_WEBHOOK_VERIFY_TOKEN` (any long random string).
- Subscribe the `messages`, `account_update` and `message_template_status_update` fields (the last keeps template approval status current; without it, press "Sync templates"). (Verified that `account_update` is needed; **Unverified** whether other fields are.)
- Signatures are checked with `META_APP_SECRET` (`X-Hub-Signature-256`).

## 4. Environment variables (names only; see `.env.example`)
`META_APP_ID`, `META_APP_SECRET`, `META_EMBEDDED_SIGNUP_CONFIG_ID`, `META_GRAPH_VERSION` (no default; set a supported version), `META_WEBHOOK_VERIFY_TOKEN`, optional `META_EMBEDDED_SIGNUP_VERSION` (default `v5`), `WHATSAPP_STUDIO=1` to show the pages.

## 5. Behaviour to know
- Embedded Signup is sent as **v5** with coexistence switched **off** (`whatsapp_business_app_onboarding` disabled). Numbers already in the WhatsApp Business app are refused with a plain message.
- The browser only supplies Meta's one-time code and what it *claims*. The server exchanges the code, reads the account and numbers with the customer's token, and rejects anything another organization holds.
- Numbers Meta reports as not `CONNECTED` are registered with a random 6-digit PIN, stored sealed.
- Business tokens are stored sealed (AES-256-GCM) and never returned to the browser.

## 5b. Templates (Phase 5)
- Templates are created and approved in Meta's WhatsApp Manager. RUNVAX reads them (`GET /{waba}/message_templates`) and never creates or edits them.
- Staff can send an approved template after the 24-hour window. Only plain-text body blanks (`{{1}}`, `{{2}}`…) are supported. Templates with image/video/document headers, header or button variables, named variables, one-time-code (authentication) templates or other button types are listed but marked "not available to send from RUNVAX yet".
- Meta may charge for template messages; RUNVAX does no billing for them (usage is only recorded for reporting).

## 5c. Files (Phase 6, migration 60)
- Inbound: images, documents, audio, video and stickers are recorded as details only (kind, type, name, Meta's media id). RUNVAX does **not** store the file; a team member opening it makes RUNVAX fetch it from Meta on demand (Meta keeps media for a limited time, so old files may be gone). A caption is treated as what the customer said; a file with no caption gets the plain "text only" reply. A shared location is passed to the agent as a sentence.
- Opening a file: only https addresses on Meta's own hosts are fetched, no redirects, 16 MB cap. JPEG/PNG/WebP display in the page; every other type downloads (never runs as a page).
- Outbound (staff only, inside the 24-hour window): JPEG/PNG images up to 5 MB and PDF/Word/Excel/PowerPoint/text documents up to 10 MB, checked against the file's own bytes. After the window, send an approved template instead.
- Not built: the AI agent sending images/documents or interactive buttons/lists (needs changes to the chat engine, deliberately left alone), audio/video sending, reading the content of customers' files.

## 5d. Coexistence: a number that stays in the WhatsApp Business app (Phase 7)
Off by default. Switch on with `WHATSAPP_COEXISTENCE=1` (needs `META_EMBEDDED_SIGNUP_VERSION=v5`). While off, RUNVAX sends the Embedded Signup opt-out and refuses a number Meta reports as also in the Business app (the server checks with Meta; the browser is never trusted).
- Webhook fields to subscribe in the Meta dashboard: `smb_message_echoes` and `account_update` (plus the existing `messages`). `history` and `smb_app_state_sync` may also arrive; RUNVAX records only that they arrived and **ignores their content**.
- Customers need the WhatsApp Business app 2.24.17 or later (per Meta's docs; confirm on your test number).
- No phone registration or PIN is done for these numbers.
- A message sent from the Business app arrives as an echo. If the customer already has a RUNVAX conversation, it is added as "Staff - WhatsApp Business app" and the conversation moves to human takeover (the agent stops replying). An echo never starts a conversation. Edits and revokes are ignored.
- A disconnect, offboarding (`PARTNER_REMOVED`, `ACCOUNT_OFFBOARDED`) marks the connection "needs action"; `ACCOUNT_RECONNECTED` clears it.
- **Not requested, not imported:** chat history and contact sync. Meta says a partner has about 24 hours to start a sync, otherwise the customer may need to redo the flow. Whether skipping it blocks onboarding is **unverified**; test on a spare number first.
- Unverified against live Meta: echo and `account_update` payload shapes, the app-version minimum, and `is_on_biz_app` on the phone-number lookup.

## 6. Unverified against live Meta
The media request shapes (`GET /{media-id}`, `POST /{phone-number-id}/media` multipart, image/document message bodies), the fields Meta puts on inbound media messages, the 5 MB image limit and Meta's media retention period,
Template field names and the `message_template_status_update` payload (`event`, `message_template_id`, `message_template_name`, `message_template_language`, `reason`), the template send body shape and Meta's template error codes (132000/132001/132012) used for the "sync and try again" message,
`debug_token` output (`granular_scopes` / `target_ids`), `extras.setup`, the phone `status` values, the 24-hour service-window constant, which webhook fields beyond `messages` / `account_update` are required.

## 7. Still to build / provide
Data-deletion page and privacy section are built (Phase 8: `/data-deletion`, `/privacy` section 2a). Not built: a Meta data-deletion *callback* (we give Meta the instructions URL instead), a self-serve purge button; agent-sent interactive messages (buttons/lists) and agent-sent media (need chat-engine changes).
