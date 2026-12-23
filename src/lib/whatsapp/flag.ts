/** WhatsApp Bot Studio's pages are hidden until it is switched on for this deployment. The API stays safe on its own (it needs the Meta settings and an admin role). */
export const whatsappStudioEnabled = (env: NodeJS.ProcessEnv = process.env) => env.WHATSAPP_STUDIO === '1';

/**
 * Coexistence: a number that is used in the WhatsApp Business app AND connected to RUNVAX at the same time. Off unless switched on, because it has not been run against
 * live Meta. Only Embedded Signup v5 is supported (in v5 Meta turns it on by default unless it is opted out).
 */
export const coexistenceEnabled = (env: NodeJS.ProcessEnv = process.env) => env.WHATSAPP_COEXISTENCE === '1' && (env.META_EMBEDDED_SIGNUP_VERSION ?? 'v5').trim() === 'v5';
/** Who is shown as handling a conversation when the business replied from its own WhatsApp Business app. */
export const APP_HANDLER = 'whatsapp-app';
