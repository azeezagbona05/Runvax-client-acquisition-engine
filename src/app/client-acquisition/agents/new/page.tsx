import { redirect } from 'next/navigation';

/** The earlier address of the builder: a chosen template goes to the category it belongs to. */
export default async function Page({ searchParams }: { searchParams: Promise<{ template?: string }> }) {
  const t = (await searchParams).template;
  redirect(t === 'visibility' ? '/client-acquisition/visibility/agents/new' : `/client-acquisition/receptionist/agents/new${t ? `?template=${encodeURIComponent(t)}` : ''}`);
}
