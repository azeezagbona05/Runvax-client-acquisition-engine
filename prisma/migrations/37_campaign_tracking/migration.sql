-- CreateTable
CREATE TABLE `CampaignTracking` (
    `id` VARCHAR(191) NOT NULL,
    `orgId` VARCHAR(191) NOT NULL,
    `scopeKey` VARCHAR(191) NOT NULL,
    `studioId` VARCHAR(191) NULL,
    `metaPixelId` VARCHAR(20) NULL,
    `ga4Id` VARCHAR(20) NULL,
    `gadsId` VARCHAR(20) NULL,
    `gadsLeadLabel` VARCHAR(40) NULL,
    `gadsContactLabel` VARCHAR(40) NULL,
    `tiktokPixelId` VARCHAR(32) NULL,
    `linkedinPartnerId` VARCHAR(12) NULL,
    `linkedinConversionId` VARCHAR(16) NULL,
    `consentMode` VARCHAR(8) NULL,
    `updatedById` VARCHAR(40) NULL,
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `CampaignTracking_orgId_scopeKey_key`(`orgId`, `scopeKey`),
    INDEX `CampaignTracking_studioId_idx`(`studioId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `CampaignEvent` (
    `id` VARCHAR(191) NOT NULL,
    `orgId` VARCHAR(191) NOT NULL,
    `studioId` VARCHAR(191) NOT NULL,
    `pageId` VARCHAR(191) NOT NULL,
    `eventId` VARCHAR(80) NOT NULL,
    `kind` VARCHAR(24) NOT NULL,
    `visitor` VARCHAR(32) NOT NULL,
    `referrerHost` VARCHAR(191) NULL,
    `utmSource` VARCHAR(100) NULL,
    `utmMedium` VARCHAR(100) NULL,
    `utmCampaign` VARCHAR(100) NULL,
    `utmContent` VARCHAR(100) NULL,
    `utmTerm` VARCHAR(100) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `CampaignEvent_pageId_eventId_key`(`pageId`, `eventId`),
    INDEX `CampaignEvent_orgId_studioId_kind_createdAt_idx`(`orgId`, `studioId`, `kind`, `createdAt`),
    INDEX `CampaignEvent_pageId_createdAt_idx`(`pageId`, `createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `CampaignTracking` ADD CONSTRAINT `CampaignTracking_orgId_fkey` FOREIGN KEY (`orgId`) REFERENCES `Organization`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `CampaignTracking` ADD CONSTRAINT `CampaignTracking_studioId_fkey` FOREIGN KEY (`studioId`) REFERENCES `CampaignStudio`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `CampaignEvent` ADD CONSTRAINT `CampaignEvent_orgId_fkey` FOREIGN KEY (`orgId`) REFERENCES `Organization`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `CampaignEvent` ADD CONSTRAINT `CampaignEvent_studioId_fkey` FOREIGN KEY (`studioId`) REFERENCES `CampaignStudio`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `CampaignEvent` ADD CONSTRAINT `CampaignEvent_pageId_fkey` FOREIGN KEY (`pageId`) REFERENCES `CampaignPage`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
