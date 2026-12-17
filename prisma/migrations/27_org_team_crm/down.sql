-- Manual rollback for 27_org_team_crm (not run by any tool). Drops only what this migration added.
DROP INDEX `LeadAssignment_orgId_idx` ON `LeadAssignment`;
DROP INDEX `CrmTask_orgId_idx` ON `CrmTask`;
DROP INDEX `CrmNote_orgId_idx` ON `CrmNote`;
ALTER TABLE `LeadAssignment` DROP COLUMN `orgId`;
ALTER TABLE `CrmTask` DROP COLUMN `orgId`;
ALTER TABLE `CrmNote` DROP COLUMN `orgId`;
