-- Manual rollback for 31_crm_conversations. Drops only the CrmConversation table (the transcripts in CustomAgentChat are untouched).
DROP TABLE IF EXISTS `CrmConversation`;
-- then: DELETE FROM _prisma_migrations WHERE migration_name = '31_crm_conversations';
