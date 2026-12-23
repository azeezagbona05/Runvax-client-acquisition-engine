import { AsyncLocalStorage } from 'node:async_hooks';
import { getConnection } from './store';

/** A user's own Apollo key, made visible to apollo.ts for the rest of the current request. */
export interface UserKeys { apollo?: string }
export const keyStore = new AsyncLocalStorage<UserKeys>();

/** Call once at the top of a route (or job) that does lookups for this user. Falls back to the platform keys when they have none. */
export async function useUserKeys(userId: string): Promise<void> {
  try {
    const a = await getConnection(userId, 'apollo');
    const keys: UserKeys = {};
    if (a?.status === 'connected' && a.secrets.apiKey) keys.apollo = a.secrets.apiKey;
    keyStore.enterWith(keys);
  } catch { /* table not migrated yet or no secret: platform keys apply */ }
}
