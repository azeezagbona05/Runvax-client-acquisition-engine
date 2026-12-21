import { CategorySettings } from '@/components/acq/agents/CategoryPages';

export const metadata = { title: 'Visibility Agent settings' };

export default function Page() {
  return <CategorySettings kind="visibility" />;
}
