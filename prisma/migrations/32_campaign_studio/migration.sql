-- CreateTable
CREATE TABLE `CampaignStudio` (
    `id` VARCHAR(191) NOT NULL,
    `orgId` VARCHAR(191) NOT NULL,
    `createdById` VARCHAR(40) NULL,
    `name` VARCHAR(160) NOT NULL,
    `status` VARCHAR(10) NOT NULL DEFAULT 'draft',
    `prompt` TEXT NULL,
    `brief` JSON NULL,
    `strategy` JSON NULL,
    `adContent` JSON NULL,
    `source` VARCHAR(8) NOT NULL DEFAULT 'rules',
    `outreachCampaignId` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `CampaignStudio_orgId_status_updatedAt_idx`(`orgId`, `status`, `updatedAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `CampaignStudio` ADD CONSTRAINT `CampaignStudio_orgId_fkey` FOREIGN KEY (`orgId`) REFERENCES `Organization`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
