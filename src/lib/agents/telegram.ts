import { safeFetch } from '@/lib/safeFetch';

const api = (token: string, method: string) => `https://api.telegram.org/bot${token}/${method}`;
async function call<T>(token: string, method: string, body?: unknown): Promise<{ ok: boolean; result?: T; description?: string }> {
  try {
    const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 10_000);
    const res = await safeFetch(api(token, method), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}), signal: ctl.signal }); clearTimeout(t);
    return await res.json() as { ok: boolean; result?: T; description?: string };
  } catch { return { ok: false, description: 'Could not reach Telegram.' }; }
}
export const validToken = (t: string) => /^\d{6,12}:[A-Za-z0-9_-]{30,50}$/.test(t);
export const getMe = (token: string) => call<{ username: string; first_name: string }>(token, 'getMe');
export const setWebhook = (token: string, url: string, secret: string) => call<boolean>(token, 'setWebhook', { url, secret_token: secret, allowed_updates: ['message'], drop_pending_updates: true });
export const deleteWebhook = (token: string) => call<boolean>(token, 'deleteWebhook', { drop_pending_updates: true });
export const sendMessage = (token: string, chatId: number | string, text: string) => call(token, 'sendMessage', { chat_id: chatId, text: text.slice(0, 3800), disable_web_page_preview: true });

/** Everything below is used by Telegram Bot Studio (lib/telegram). The functions above are unchanged: the per-agent connection depends on them. */
export interface TgResult<T> { ok: boolean; result?: T; description?: string; error_code?: number; parameters?: { retry_after?: number } }
async function callFull<T>(token: string, method: string, body?: unknown): Promise<TgResult<T>> {
  try {
    const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 10_000);
    const res = await safeFetch(api(token, method), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}), signal: ctl.signal }); clearTimeout(t);
    return await res.json() as TgResult<T>;
  } catch { return { ok: false, description: 'Could not reach Telegram.', error_code: 0 }; }
}
export interface TgBot { id: number; is_bot: boolean; username?: string; first_name: string; can_join_groups?: boolean; can_read_all_group_messages?: boolean; supports_inline_queries?: boolean }
export interface TgWebhookInfo { url: string; pending_update_count: number; last_error_date?: number; last_error_message?: string; max_connections?: number }
export const getMeFull = (token: string) => callFull<TgBot>(token, 'getMe');
export const getWebhookInfo = (token: string) => callFull<TgWebhookInfo>(token, 'getWebhookInfo');
/** Registers the webhook for message updates only. Existing queued updates are kept (nothing is dropped). */
export const setWebhookKeep = (token: string, url: string, secret: string) => callFull<boolean>(token, 'setWebhook', { url, secret_token: secret, allowed_updates: ['message'], max_connections: 20 });
export const deleteWebhookKeep = (token: string) => callFull<boolean>(token, 'deleteWebhook', { drop_pending_updates: false });
export const sendMessageFull = (token: string, chatId: number | string, text: string) => callFull<{ message_id: number }>(token, 'sendMessage', { chat_id: chatId, text: text.slice(0, 3800), disable_web_page_preview: true });
