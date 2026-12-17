-- Manual rollback for 29_prospect_org_unique_wa_sender (not run by any tool).
-- WARNING: recreating the one-per-person unique key FAILS if one person now holds the same business in two organizations. Check first:
--   SELECT userId, businessId, COUNT(*) FROM `Prospect` GROUP BY userId, businessId HAVING COUNT(*) > 1;
-- and resolve (for example by deleting or soft-deleting the extra copies) before running this file.
CREATE INDEX `Prospect_orgId_businessId_idx` ON `Prospect`(`orgId`, `businessId`);
CREATE UNIQUE INDEX `Prospect_userId_businessId_key` ON `Prospect`(`userId`, `businessId`);
DROP INDEX `Prospect_orgId_businessId_key` ON `Prospect`;
DROP INDEX `Prospect_userId_businessId_idx` ON `Prospect`;
ALTER TABLE `Prospect` DROP COLUMN `deletedAt`, DROP COLUMN `deletedById`;
ALTER TABLE `OutreachCampaign` DROP COLUMN `waSenderKind`;
