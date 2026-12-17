-- Manual rollback for 28_org_integrations_prospects (not run by any tool). Drops only what this migration added.
DROP TABLE `OrgBrief`;
DROP TABLE `OrgIntegration`;
DROP INDEX `Prospect_orgId_businessId_idx` ON `Prospect`;
ALTER TABLE `Prospect` DROP COLUMN `orgId`;
ALTER TABLE `OutreachCampaign` DROP COLUMN `senderKind`;
