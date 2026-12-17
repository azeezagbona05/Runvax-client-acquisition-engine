-- AlterTable
ALTER TABLE `Prospect` ADD COLUMN `orgId` VARCHAR(191) NULL;

-- AlterTable
ALTER TABLE `OutreachCampaign` ADD COLUMN `senderKind` VARCHAR(10) NOT NULL DEFAULT 'personal';

-- CreateIndex
CREATE INDEX `Prospect_orgId_businessId_idx` ON `Prospect`(`orgId`, `businessId`);

-- CreateTable
CREATE TABLE `OrgIntegration` (
    `id` VARCHAR(191) NOT NULL,
    `orgId` VARCHAR(191) NOT NULL,
    `provider` VARCHAR(16) NOT NULL,
    `secret` TEXT NULL,
    `meta` JSON NULL,
    `status` VARCHAR(12) NOT NULL DEFAULT 'connected',
    `statusDetail` VARCHAR(500) NULL,
    `connectedById` VARCHAR(40) NOT NULL,
    `lastCheckedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `OrgIntegration_orgId_provider_key`(`orgId`, `provider`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `OrgBrief` (
    `id` VARCHAR(191) NOT NULL,
    `orgId` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(40) NOT NULL,
    `kind` VARCHAR(8) NOT NULL,
    `date` VARCHAR(10) NOT NULL,
    `summary` TEXT NOT NULL,
    `recommendations` JSON NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `OrgBrief_orgId_userId_kind_date_key`(`orgId`, `userId`, `kind`, `date`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `OrgIntegration` ADD CONSTRAINT `OrgIntegration_orgId_fkey` FOREIGN KEY (`orgId`) REFERENCES `Organization`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `OrgBrief` ADD CONSTRAINT `OrgBrief_orgId_fkey` FOREIGN KEY (`orgId`) REFERENCES `Organization`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
