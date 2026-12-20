-- Manual rollback for 37_campaign_tracking. Drops only the two new tables: saved tracking IDs and first-party page events are deleted. Leads and submissions are not touched.
DROP TABLE IF EXISTS `CampaignEvent`;
DROP TABLE IF EXISTS `CampaignTracking`;
-- then: DELETE FROM _prisma_migrations WHERE migration_name = '37_campaign_tracking';
