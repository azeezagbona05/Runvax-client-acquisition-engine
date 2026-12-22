-- Manual rollback for 45_campaign_funnel. Only forgets which receptionist and sequences were attached to each campaign; nothing else changes.
ALTER TABLE `CampaignStudio` DROP COLUMN `funnel`;
