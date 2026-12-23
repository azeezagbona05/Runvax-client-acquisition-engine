# WhatsApp Bot Studio: Meta dashboard setup

What you must do in Meta's dashboards before a customer can connect WhatsApp through RUNVAX. None of it can be done from code.

**How reliable this is.** Values marked *(from the code)* are what RUNVAX actually calls or expects today. Menu names and screens marked *(check)* are from memory of Meta's dashboard and from `docs/whatsapp-bot-studio-assessment.md`; Meta renames them often, so follow Meta's current Embedded Signup and Tech Provider pages if a label differs. Nothing here has been tested against a real Meta app yet.

Links:
- Embedded Signup: https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/overview
- Become a Tech Provider: https://developers.facebook.com/documentation/business-messaging/whatsapp/solution-providers/get-started-for-tech-providers
- App Review: https://developers.facebook.com/documentation/business-messaging/whatsapp/solution-providers/app-review

---

## 0. What you need first

- A Facebook account that administers RUNVAX's **Meta Business portfolio** (business.facebook.com).
- RUNVAX's legal business details, for business verification.
- Live URLs: `https://runvax.com/privacy`, `https://runvax.com/terms` (both exist).
- A **data deletion** page or callback URL. **RUNVAX does not have one yet** (the assessment doc flags this). Meta requires one before the app can go live; build it before step 6.

## 1. Business portfolio and verification

1. Open **Meta Business Suite → Settings → Business info** and make sure the RUNVAX business portfolio exists with the correct legal name, address, website and phone.
2. Start **Business verification** (Security centre). Meta needs to approve it before you can become a Tech Provider or get Advanced Access. It can take days and may ask for documents.

## 2. Create the Meta app (one app for all customers)

1. Go to https://developers.facebook.com/apps → **Create app**.
2. Use case / type: **Business** (check: the wizard may call it "Other → Business"). Connect it to the RUNVAX business portfolio.
3. Under **App settings → Basic** fill in:
   - App name, contact email
   - **Privacy policy URL:** `https://runvax.com/privacy`
   - **Terms of service URL:** `https://runvax.com/terms`
   - **Data deletion** URL or callback (see section 0)
   - **App domains:** `runvax.com`
4. Copy **App ID** and **App Secret** (App Secret: "Show"). These become `META_APP_ID` and `META_APP_SECRET`.

## 3. Add the products

1. **Add product → WhatsApp** (WhatsApp Business Platform / Cloud API).
2. **Add product → Facebook Login for Business** (this holds the Embedded Signup configuration).
3. Keep the app in **Development mode** while testing. Only the app's admins, developers and testers can complete the flow in this mode.

## 4. Become a Tech Provider

Embedded Signup is for Tech Providers. Follow Meta's "Become a Tech Provider" page: register the business as a Tech Provider and accept the terms. This needs business verification (section 1).

## 5. Embedded Signup configuration

1. **Facebook Login for Business → Configurations → Create configuration**.
2. Choose the **WhatsApp Embedded Signup** template (check: the wizard offers a template for this).
3. Permissions on the configuration, both required *(from the code, `REQUIRED_SCOPES`)*:
   - `whatsapp_business_management`
   - `whatsapp_business_messaging`
4. Save and copy the **Configuration ID**. This is `META_EMBEDDED_SIGNUP_CONFIG_ID`.
5. **Facebook Login for Business → Settings**: add `runvax.com` to the allowed domains for the JavaScript SDK, and turn on **Login with the JavaScript SDK** (check: wording varies).
6. **Coexistence is switched off** in RUNVAX's launch settings (the launcher sends `whatsapp_business_app_onboarding: false`). Do not promise it to customers.

The Embedded Signup version RUNVAX asks for defaults to `v5`; override with `META_EMBEDDED_SIGNUP_VERSION` if Meta's current version differs.

## 6. Webhook

1. **WhatsApp → Configuration → Webhook → Edit**. *(check)*
2. **Callback URL:** `https://runvax.com/api/integrations/whatsapp/webhook` *(from the code)*
3. **Verify token:** the same value as `META_WEBHOOK_VERIFY_TOKEN`.
4. **Set the variables and redeploy before clicking Verify**, or the endpoint answers 403.
5. Subscribe to these webhook fields *(from the code, `inbox.ts`)*:
   - `messages` (incoming messages and delivery statuses)
   - `message_template_status_update` (template approvals and rejections)
   - Account and quality events are stored but not acted on yet: `account_update`, `phone_number_quality_update`, `phone_number_name_update` (optional for now).
6. Incoming POSTs are accepted only with a valid `X-Hub-Signature-256`, which is computed with `META_APP_SECRET`. Without that secret set, RUNVAX refuses events (HTTP 503) by design.

Per-customer webhook subscription is done by RUNVAX itself when a customer connects (`POST /{waba-id}/subscribed_apps`), so you do not subscribe each customer by hand.

## 7. Environment variables (Vercel → Project → Settings → Environment Variables)

| Variable | Value |
|---|---|
| `META_APP_ID` | App ID from step 2 |
| `META_APP_SECRET` | App Secret from step 2 |
| `META_EMBEDDED_SIGNUP_CONFIG_ID` | Configuration ID from step 5 |
| `META_GRAPH_VERSION` | A currently supported Graph API version such as `v23.0`. Read Meta's changelog; there is deliberately no default. |
| `META_WEBHOOK_VERIFY_TOKEN` | A long random string you invent; same value in step 6 |
| `META_EMBEDDED_SIGNUP_VERSION` | Optional, defaults to `v5` |

Set them for **Production** (and Preview if you test there), then **redeploy**: new variables only apply to new deployments.

## 8. Test in development mode (no App Review needed)

1. Add your own Facebook account as an app **admin/developer/tester** (App roles).
2. Use a **test WhatsApp Business Account and Meta test number** (WhatsApp → API Setup), or a spare number you own. Do not message real customers.
3. Run the connect flow from RUNVAX as one of those users.
4. Check that: the account and number appear, a webhook arrives (`last webhook` updates), and an incoming message gets an AI reply.

> Note: at the time of writing there is **no connect screen in the RUNVAX UI**. The API, webhook and data layer are live, but a customer-facing "Connect WhatsApp" page still has to be built before this can be exercised from the app.

## 9. Going live: App Review and Advanced Access

To onboard businesses other than your own, the app needs **Advanced Access** to both permissions through **App Review**:

1. Switch the app to **Live mode** (requires privacy policy, terms, data deletion, app icon and a verified business).
2. **App Review → Permissions and features**: request advanced access for `whatsapp_business_management` and `whatsapp_business_messaging`.
3. Provide for each: a clear use-case description, a **screencast** of the full flow (customer clicks Connect, completes Embedded Signup, assigns an agent, sends and receives a message), and test credentials Meta's reviewers can use.
4. Wait for approval. Do not tell customers WhatsApp is available until it is approved.

## 10. Open questions to settle in the dashboard

These are unconfirmed (assessment doc, section 2). Do not rely on them until checked:

- **Who pays Meta's conversation charges** under Embedded Signup (customer's payment method on their own WABA vs a credit line). This decides the billing design.
- **Token model**: confirm against Meta's current page how long the token from Embedded Signup lives and whether it needs refreshing.
- **Coexistence** eligibility, countries and limits.
- **Customer-service window** (the code assumes 24 hours) and current template pricing.

## Quick checklist

- [ ] Business verified
- [ ] Meta app created, privacy / terms / data-deletion URLs set
- [ ] Data-deletion page built on runvax.com
- [ ] WhatsApp and Facebook Login for Business products added
- [ ] Tech Provider registered
- [ ] Embedded Signup configuration created (both permissions), Config ID copied
- [ ] `runvax.com` allowed for the JS SDK
- [ ] Five env vars set in Vercel and redeployed
- [ ] Webhook callback verified, `messages` and `message_template_status_update` subscribed
- [ ] Tested with a test number in development mode
- [ ] Connect screen built in RUNVAX
- [ ] App Review submitted and approved (Advanced Access)
