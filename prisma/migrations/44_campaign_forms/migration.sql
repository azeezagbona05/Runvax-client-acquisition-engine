-- AlterTable
ALTER TABLE `CampaignStudio` ADD COLUMN `destination` VARCHAR(10) NULL;

-- AlterTable
ALTER TABLE `CampaignSubmission` ADD COLUMN `formId` VARCHAR(191) NULL,
    ADD COLUMN `pageUrl` VARCHAR(500) NULL,
    MODIFY `pageId` VARCHAR(191) NULL,
    MODIFY `landingPath` VARCHAR(80) NULL;

-- AlterTable
ALTER TABLE `CampaignEvent` ADD COLUMN `formId` VARCHAR(191) NULL,
    ADD COLUMN `pageUrl` VARCHAR(500) NULL,
    MODIFY `pageId` VARCHAR(191) NULL;

-- CreateTable
CREATE TABLE `CampaignForm` (
    `id` VARCHAR(191) NOT NULL,
    `orgId` VARCHAR(191) NOT NULL,
    `studioId` VARCHAR(191) NOT NULL,
    `pageId` VARCHAR(191) NULL,
    `publicKey` VARCHAR(40) NOT NULL,
    `name` VARCHAR(120) NOT NULL,
    `kind` VARCHAR(8) NOT NULL,
    `status` VARCHAR(10) NOT NULL DEFAULT 'draft',
    `config` JSON NOT NULL,
    `publishedConfig` JSON NULL,
    `destinationUrl` VARCHAR(1000) NULL,
    `lastSeenHost` VARCHAR(191) NULL,
    `lastSeenAt` DATETIME(3) NULL,
    `publishedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `CampaignForm_pageId_key`(`pageId`),
    UNIQUE INDEX `CampaignForm_publicKey_key`(`publicKey`),
    INDEX `CampaignForm_orgId_studioId_idx`(`orgId`, `studioId`),
    INDEX `CampaignForm_studioId_idx`(`studioId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateIndex
CREATE UNIQUE INDEX `CampaignSubmission_formId_submissionId_key` ON `CampaignSubmission`(`formId`, `submissionId`);

-- CreateIndex
CREATE UNIQUE INDEX `CampaignEvent_formId_eventId_key` ON `CampaignEvent`(`formId`, `eventId`);

-- AddForeignKey
ALTER TABLE `CampaignSubmission` ADD CONSTRAINT `CampaignSubmission_formId_fkey` FOREIGN KEY (`formId`) REFERENCES `CampaignForm`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `CampaignForm` ADD CONSTRAINT `CampaignForm_orgId_fkey` FOREIGN KEY (`orgId`) REFERENCES `Organization`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `CampaignForm` ADD CONSTRAINT `CampaignForm_studioId_fkey` FOREIGN KEY (`studioId`) REFERENCES `CampaignStudio`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `CampaignForm` ADD CONSTRAINT `CampaignForm_pageId_fkey` FOREIGN KEY (`pageId`) REFERENCES `CampaignPage`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `CampaignEvent` ADD CONSTRAINT `CampaignEvent_formId_fkey` FOREIGN KEY (`formId`) REFERENCES `CampaignForm`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

