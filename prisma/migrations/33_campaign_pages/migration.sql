-- CreateTable
CREATE TABLE `CampaignPage` (
    `id` VARCHAR(191) NOT NULL,
    `orgId` VARCHAR(191) NOT NULL,
    `studioId` VARCHAR(191) NOT NULL,
    `slug` VARCHAR(64) NOT NULL,
    `layout` VARCHAR(12) NOT NULL DEFAULT 'classic',
    `status` VARCHAR(12) NOT NULL DEFAULT 'draft',
    `content` JSON NOT NULL,
    `publishedContent` JSON NULL,
    `previewTokenHash` VARCHAR(64) NULL,
    `previewExpiresAt` DATETIME(3) NULL,
    `customDomain` VARCHAR(190) NULL,
    `publishedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `CampaignPage_slug_key`(`slug`),
    UNIQUE INDEX `CampaignPage_studioId_key`(`studioId`),
    UNIQUE INDEX `CampaignPage_customDomain_key`(`customDomain`),
    INDEX `CampaignPage_orgId_status_idx`(`orgId`, `status`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `CampaignPage` ADD CONSTRAINT `CampaignPage_orgId_fkey` FOREIGN KEY (`orgId`) REFERENCES `Organization`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `CampaignPage` ADD CONSTRAINT `CampaignPage_studioId_fkey` FOREIGN KEY (`studioId`) REFERENCES `CampaignStudio`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
