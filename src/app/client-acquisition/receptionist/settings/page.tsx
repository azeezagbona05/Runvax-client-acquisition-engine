import { CategorySettings } from '@/components/acq/agents/CategoryPages';

export const metadata = { title: 'AI Receptionist settings' };

export default function Page() {
  return <CategorySettings kind="assistant" />;
}
