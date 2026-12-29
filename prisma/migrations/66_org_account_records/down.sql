-- Roll the code back first. The index step fails if one person has the same search saved in two businesses; delete the extra rows first.
CREATE UNIQUE INDEX `SearchHistory_userId_industry_location_key` ON `SearchHistory`(`userId`, `industry`, `location`);
DROP INDEX `SearchHistory_userId_orgId_industry_location_key` ON `SearchHistory`;
ALTER TABLE `SearchHistory` DROP COLUMN `orgId`;
ALTER TABLE `AgentActivity` DROP COLUMN `orgId`;
ALTER TABLE `Campaign` DROP COLUMN `orgId`;
