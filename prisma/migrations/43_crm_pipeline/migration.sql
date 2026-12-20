-- AlterTable
ALTER TABLE `CrmContactTask` ADD COLUMN `opportunityId` VARCHAR(40) NULL;

-- CreateTable
CREATE TABLE `CrmPipeline` (
    `id` VARCHAR(191) NOT NULL,
    `orgId` VARCHAR(191) NOT NULL,
    `name` VARCHAR(80) NOT NULL,
    `currency` VARCHAR(3) NOT NULL DEFAULT 'USD',
    `position` INTEGER NOT NULL DEFAULT 0,
    `archivedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `CrmPipeline_orgId_name_key`(`orgId`, `name`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `CrmStage` (
    `id` VARCHAR(191) NOT NULL,
    `orgId` VARCHAR(191) NOT NULL,
    `pipelineId` VARCHAR(191) NOT NULL,
    `name` VARCHAR(60) NOT NULL,
    `kind` VARCHAR(5) NOT NULL DEFAULT 'open',
    `position` INTEGER NOT NULL DEFAULT 0,

    INDEX `CrmStage_pipelineId_position_idx`(`pipelineId`, `position`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `CrmOpportunity` (
    `id` VARCHAR(191) NOT NULL,
    `orgId` VARCHAR(191) NOT NULL,
    `pipelineId` VARCHAR(191) NOT NULL,
    `stageId` VARCHAR(191) NOT NULL,
    `contactId` VARCHAR(191) NOT NULL,
    `companyId` VARCHAR(40) NULL,
    `leadId` VARCHAR(40) NULL,
    `title` VARCHAR(160) NOT NULL,
    `value` DECIMAL(14, 2) NULL,
    `assigneeId` VARCHAR(40) NULL,
    `expectedCloseAt` DATETIME(3) NULL,
    `source` VARCHAR(24) NOT NULL DEFAULT 'manual',
    `status` VARCHAR(5) NOT NULL DEFAULT 'open',
    `lostReason` VARCHAR(300) NULL,
    `closedAt` DATETIME(3) NULL,
    `createdById` VARCHAR(40) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,
    `deletedAt` DATETIME(3) NULL,

    INDEX `CrmOpportunity_orgId_pipelineId_status_idx`(`orgId`, `pipelineId`, `status`),
    INDEX `CrmOpportunity_orgId_assigneeId_idx`(`orgId`, `assigneeId`),
    INDEX `CrmOpportunity_contactId_idx`(`contactId`),
    INDEX `CrmOpportunity_companyId_idx`(`companyId`),
    INDEX `CrmOpportunity_stageId_idx`(`stageId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `CrmPipeline` ADD CONSTRAINT `CrmPipeline_orgId_fkey` FOREIGN KEY (`orgId`) REFERENCES `Organization`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `CrmStage` ADD CONSTRAINT `CrmStage_pipelineId_fkey` FOREIGN KEY (`pipelineId`) REFERENCES `CrmPipeline`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `CrmOpportunity` ADD CONSTRAINT `CrmOpportunity_orgId_fkey` FOREIGN KEY (`orgId`) REFERENCES `Organization`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `CrmOpportunity` ADD CONSTRAINT `CrmOpportunity_pipelineId_fkey` FOREIGN KEY (`pipelineId`) REFERENCES `CrmPipeline`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `CrmOpportunity` ADD CONSTRAINT `CrmOpportunity_stageId_fkey` FOREIGN KEY (`stageId`) REFERENCES `CrmStage`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `CrmOpportunity` ADD CONSTRAINT `CrmOpportunity_contactId_fkey` FOREIGN KEY (`contactId`) REFERENCES `CrmContact`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

