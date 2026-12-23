# WhatsApp: Meta App Review pack (Phase 8)

Everything here is a **draft for the owner to submit**. Nothing has been submitted, and nothing has run against live Meta.
Status key: **Ready** = built and tested locally against the fake Meta. **Owner action** = only the owner can do it in Meta's dashboard. **Needs Meta approval**.

## 1. Before submitting (Owner action)
1. One Meta app (type Business), owned by RUNVAX's Meta Business portfolio; Business Verification complete; Tech Provider registration. *Needs Meta approval.*
2. App settings > Basic: App icon, Privacy Policy URL `https://runvax.com/privacy`, **User data deletion** = *Data deletion instructions URL* `https://runvax.com/data-deletion`, Terms URL `https://runvax.com/terms`, category, contact email.
3. Facebook Login for Business: add the Embedded Signup configuration (config id goes in `META_EMBEDDED_SIGNUP_CONFIG_ID`); allowed domains and OAuth redirect URIs are HTTPS only (see `whatsapp-meta-dashboard-setup.md` section 2).
4. Webhook: callback `https://runvax.com/api/integrations/whatsapp/webhook`, verify token and app secret set in the environment (names in `.env.example`). Fields: `messages`, `message_template_status_update`, `account_update`; add `smb_message_echoes` only if coexistence is switched on.
5. The deployed site must contain this release (migrations 55-60 applied first). **Do not submit before that: reviewers use the live site.**
6. Provide Meta a **test login** to RUNVAX (a throwaway organization, not a customer's) and a test WhatsApp number.

## 2. Permissions to request
| Permission | Why RUNVAX needs it | Where a reviewer sees it |
|---|---|---|
| `whatsapp_business_management` | After the customer finishes Embedded Signup, read their WhatsApp Business Account and phone numbers, subscribe our webhook to it, and list/sync their message templates. | Channels > WhatsApp: connect, "Sync", Templates list |
| `whatsapp_business_messaging` | Send replies from the customer's number: AI receptionist answers, staff replies, approved templates, and files (JPEG/PNG, PDF/Office/text) to people who messaged them. | Customer's conversation in CRM > Conversations; reply, template and file buttons |

Not requested: `business_management`, ads, catalogue, payments, Instagram/Facebook messaging.

## 3. Use-case text (draft)
> RUNVAX is a business software platform. Businesses (our customers) connect their own WhatsApp number through Embedded Signup so an AI receptionist, and the business's staff, can answer the customers who message them, inside RUNVAX's shared inbox/CRM. We only receive messages sent to the connected number and only message people who contacted that number or who gave consent via an approved template. We read the account and phone numbers to complete onboarding and subscribe the webhook, and sync template status so staff send only approved templates. Customers can disconnect at any time (token deleted, webhook unsubscribed) and request deletion at /data-deletion.

## 4. Screencast script (one take, ~4 min, English captions) (Owner action to record)
Use the staging/throwaway organization. Show:
1. Sign in; open Client Acquisition > Channels > WhatsApp. Point out that the page shows **no tokens**.
2. Press **Connect WhatsApp**; complete the Meta popup (Embedded Signup) with the test number. Show the number listed as Connected.
3. Assign the AI Receptionist to the number and activate.
4. From a phone, message the test number; show the reply (webhook -> agent -> send).
5. Open CRM > Conversations: the same chat; press **Take over**, send a staff reply.
6. Inside the 24-hour window send a file; then show a chat outside the window where only **Send template** is offered (list shows approved templates only).
7. Press **Disconnect**; show the number as disconnected and agents paused.
8. Open `/data-deletion` and `/privacy` section 2a.

## 5. Data handling answers (for the questionnaire; all true today)
- **Data received:** message text and type, sender phone number and WhatsApp profile name, delivery statuses, file references, template status.
- **Storage:** conversation and CRM records, organization-scoped. Meta access tokens are stored encrypted (AES-256-GCM) and never sent to the browser.
- **Retention:** raw webhook payload content is scrubbed after 30 days; conversation records stay until the business deletes them or asks us to.
- **Files:** not stored; fetched from Meta only while staff open them, from Meta's own hosts, size-capped.
- **Sharing:** none with third parties beyond the AI model provider that writes the receptionist's reply (message text only).
- **Deletion:** disconnect is self-serve; deletion of stored records is by email request (no self-serve purge yet).
- **Security:** webhook signature (`X-Hub-Signature-256`) verified; roles enforced (admin connects, manager views); audit entries for connect, disconnect, takeover.

## 6. Honest gaps a reviewer may notice
- No self-serve "delete all WhatsApp data" button; the deletion page says it is by email.
- AI agent cannot send images or buttons; only staff can send files; templates cannot be created from RUNVAX (create them in Meta's manager).
- Delivery ticks are stored but not displayed.
- Coexistence history/contacts are not imported.
- Request shapes listed in `whatsapp-meta-dashboard-setup.md` section 6 are unverified live; expect to adjust after the first real connection.

## 7. Implemented and tested / awaiting credentials / awaiting review
- **Implemented and tested (fake Meta):** Embedded Signup server flow, webhook inbox, agent replies, staff takeover/reply, templates, files, coexistence (flagged), disconnect, deletion/privacy pages.
- **Awaiting Meta credentials:** a real app id/secret/config id, verify token, a test number: no live call has been made.
- **Awaiting App Review / Tech Provider approval:** advanced access for both permissions, which real customers need.
