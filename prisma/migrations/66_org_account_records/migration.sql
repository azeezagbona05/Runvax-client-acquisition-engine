-- Classic campaigns, search history and agent activity record which business they belong to, so one owner's businesses stay separate.
-- Additive: existing rows stay NULL / '' and belong to the personal workspace. Apply BEFORE deploying the code.
ALTER TABLE `Campaign` ADD COLUMN `orgId` VARCHAR(191) NULL;
ALTER TABLE `AgentActivity` ADD COLUMN `orgId` VARCHAR(191) NULL;
ALTER TABLE `SearchHistory` ADD COLUMN `orgId` VARCHAR(191) NOT NULL DEFAULT '';
-- The new unique key is created first so the userId foreign key always has an index.
CREATE UNIQUE INDEX `SearchHistory_userId_orgId_industry_location_key` ON `SearchHistory`(`userId`, `orgId`, `industry`, `location`);
DROP INDEX `SearchHistory_userId_industry_location_key` ON `SearchHistory`;
