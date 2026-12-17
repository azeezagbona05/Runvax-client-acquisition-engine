-- Manual rollback for 26_org_ownership_core (not run by any tool). Drops only the columns and indexes this migration added.
DROP INDEX `OutreachCampaign_orgId_idx` ON `OutreachCampaign`;
DROP INDEX `OutreachLead_orgId_idx` ON `OutreachLead`;
DROP INDEX `CampaignTemplate_orgId_idx` ON `CampaignTemplate`;
DROP INDEX `CustomAgent_orgId_idx` ON `CustomAgent`;
ALTER TABLE `OutreachCampaign` DROP COLUMN `orgId`;
ALTER TABLE `OutreachLead` DROP COLUMN `orgId`;
ALTER TABLE `CampaignTemplate` DROP COLUMN `orgId`;
ALTER TABLE `CustomAgent` DROP COLUMN `orgId`;
