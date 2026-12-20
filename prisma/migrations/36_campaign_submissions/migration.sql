-- CreateTable
CREATE TABLE `CampaignSubmission` (
    `id` VARCHAR(191) NOT NULL,
    `orgId` VARCHAR(191) NOT NULL,
    `studioId` VARCHAR(191) NOT NULL,
    `pageId` VARCHAR(191) NOT NULL,
    `submissionId` VARCHAR(64) NOT NULL,
    `contactId` VARCHAR(40) NOT NULL,
    `leadId` VARCHAR(40) NOT NULL,
    `createdContact` BOOLEAN NOT NULL DEFAULT false,
    `createdLead` BOOLEAN NOT NULL DEFAULT false,
    `campaignName` VARCHAR(160) NOT NULL,
    `landingPath` VARCHAR(80) NOT NULL,
    `referrerHost` VARCHAR(191) NULL,
    `utmSource` VARCHAR(100) NULL,
    `utmMedium` VARCHAR(100) NULL,
    `utmCampaign` VARCHAR(100) NULL,
    `utmContent` VARCHAR(100) NULL,
    `utmTerm` VARCHAR(100) NULL,
    `consentText` VARCHAR(200) NOT NULL,
    `consentAt` DATETIME(3) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `CampaignSubmission_pageId_submissionId_key`(`pageId`, `submissionId`),
    INDEX `CampaignSubmission_orgId_studioId_createdAt_idx`(`orgId`, `studioId`, `createdAt`),
    INDEX `CampaignSubmission_pageId_createdAt_idx`(`pageId`, `createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `CampaignSubmission` ADD CONSTRAINT `CampaignSubmission_orgId_fkey` FOREIGN KEY (`orgId`) REFERENCES `Organization`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `CampaignSubmission` ADD CONSTRAINT `CampaignSubmission_studioId_fkey` FOREIGN KEY (`studioId`) REFERENCES `CampaignStudio`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `CampaignSubmission` ADD CONSTRAINT `CampaignSubmission_pageId_fkey` FOREIGN KEY (`pageId`) REFERENCES `CampaignPage`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
