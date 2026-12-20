-- Manual rollback for 32_campaign_studio. Drops only the CampaignStudio table. Campaign plans stored in it are deleted.
DROP TABLE IF EXISTS `CampaignStudio`;
-- then: DELETE FROM _prisma_migrations WHERE migration_name = '32_campaign_studio';
