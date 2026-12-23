import { redirect } from 'next/navigation';

/** API keys moved into Settings with the other organization sections. */
export default function ApiKeysPage() { redirect('/client-acquisition/settings/api-keys'); }
