/**
 * The new website flow is opt-in per environment. Unset means the old "read 12 pages once" flow. The flag does NOT make the code safe
 * without migration 36: the schema and retrieval use it either way (docs/website-knowledge-rollout.md).
 */
export const discoveryEnabled = (): boolean => process.env.KNOWLEDGE_DISCOVERY === '1';
