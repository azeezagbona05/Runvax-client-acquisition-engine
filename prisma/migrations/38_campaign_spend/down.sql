-- Manual rollback for 38_campaign_spend. Drops only the three spend columns; the figures entered in them are lost.
ALTER TABLE `CampaignStudio` DROP COLUMN `adSpend`, DROP COLUMN `adSpendCurrency`, DROP COLUMN `adSpendUpdatedAt`;
-- then: DELETE FROM _prisma_migrations WHERE migration_name = '38_campaign_spend';
