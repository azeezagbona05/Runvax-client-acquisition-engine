-- Manual rollback for 33_campaign_pages. Drops only the CampaignPage table (published pages stop resolving; the campaigns themselves are kept).
DROP TABLE IF EXISTS `CampaignPage`;
-- then: DELETE FROM _prisma_migrations WHERE migration_name = '33_campaign_pages';
