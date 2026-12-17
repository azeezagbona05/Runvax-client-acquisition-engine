-- AlterTable
ALTER TABLE `Prospect` ADD COLUMN `deletedAt` DATETIME(3) NULL, ADD COLUMN `deletedById` VARCHAR(40) NULL;

-- AlterTable
ALTER TABLE `OutreachCampaign` ADD COLUMN `waSenderKind` VARCHAR(10) NOT NULL DEFAULT 'personal';

-- The foreign key on userId needs an index, so the replacement goes in BEFORE the old unique key comes out.
CREATE INDEX `Prospect_userId_businessId_idx` ON `Prospect`(`userId`, `businessId`);

-- One saved record per business per ORGANIZATION (NULL orgId rows, i.e. not yet backfilled, are not constrained by it).
CREATE UNIQUE INDEX `Prospect_orgId_businessId_key` ON `Prospect`(`orgId`, `businessId`);

-- DropIndex (the old one-per-person-per-business rule, and the plain index migration 28 added, now covered by the unique key)
DROP INDEX `Prospect_userId_businessId_key` ON `Prospect`;
DROP INDEX `Prospect_orgId_businessId_idx` ON `Prospect`;
