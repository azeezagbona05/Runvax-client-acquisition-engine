-- Manual rollback for 44_campaign_forms. Deletes every campaign form, and the submission and event records of forms installed on other websites
-- (they have no landing page to go back to). CRM contacts, leads and timelines are NOT touched; landing-page records are kept.
ALTER TABLE `CampaignEvent` DROP FOREIGN KEY `CampaignEvent_formId_fkey`;
ALTER TABLE `CampaignSubmission` DROP FOREIGN KEY `CampaignSubmission_formId_fkey`;
DELETE FROM `CampaignEvent` WHERE `pageId` IS NULL;
DELETE FROM `CampaignSubmission` WHERE `pageId` IS NULL;
DROP INDEX `CampaignEvent_formId_eventId_key` ON `CampaignEvent`;
DROP INDEX `CampaignSubmission_formId_submissionId_key` ON `CampaignSubmission`;
ALTER TABLE `CampaignEvent` DROP COLUMN `formId`, DROP COLUMN `pageUrl`, MODIFY `pageId` VARCHAR(191) NOT NULL;
ALTER TABLE `CampaignSubmission` DROP COLUMN `formId`, DROP COLUMN `pageUrl`, MODIFY `pageId` VARCHAR(191) NOT NULL, MODIFY `landingPath` VARCHAR(80) NOT NULL;
ALTER TABLE `CampaignStudio` DROP COLUMN `destination`;
DROP TABLE IF EXISTS `CampaignForm`;
-- then: DELETE FROM _prisma_migrations WHERE migration_name = '44_campaign_forms';
