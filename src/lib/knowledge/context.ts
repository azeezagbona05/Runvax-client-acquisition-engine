import { retrieveKnowledge, type Retrieved, type RetrievalScope } from './retrieval';

/** What the receptionist may draw on for what the visitor just said, scoped to the agent's organisation. See retrieval.ts. */
export function knowledgeFor(scope: RetrievalScope, sourceIds: string[], query: string): Promise<Retrieved> {
  return retrieveKnowledge({ scope, sourceIds, query });
}

/**
 * Compatibility wrapper: the verified details followed by the excerpts, as plain lines.
 * Without an organisation this only ever reads rows that have no organisation and belong to `userId`.
 */
export async function knowledgeExcerpts(userId: string, sourceIds: string[], query: string, orgId: string | null = null): Promise<string[]> {
  const r = await retrieveKnowledge({ scope: { orgId, userId }, sourceIds, query });
  return [...r.facts, ...r.excerpts];
}
