-- AlterTable
ALTER TABLE `CrmContact` ADD COLUMN `emailOptOutAt` DATETIME(3) NULL;

-- CreateTable
CREATE TABLE `CrmAutomation` (
    `id` VARCHAR(191) NOT NULL,
    `orgId` VARCHAR(191) NOT NULL,
    `kind` VARCHAR(8) NOT NULL,
    `name` VARCHAR(120) NOT NULL,
    `trigger` VARCHAR(24) NOT NULL,
    `conditions` JSON NULL,
    `status` VARCHAR(10) NOT NULL DEFAULT 'draft',
    `requireApproval` BOOLEAN NOT NULL DEFAULT true,
    `stopOn` JSON NOT NULL,
    `windowStart` INTEGER NOT NULL DEFAULT 9,
    `windowEnd` INTEGER NOT NULL DEFAULT 17,
    `weekdaysOnly` BOOLEAN NOT NULL DEFAULT true,
    `inactiveDays` INTEGER NULL,
    `createdById` VARCHAR(40) NULL,
    `activatedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `CrmAutomation_orgId_kind_status_idx`(`orgId`, `kind`, `status`),
    INDEX `CrmAutomation_orgId_trigger_status_idx`(`orgId`, `trigger`, `status`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `CrmAutomationStep` (
    `id` VARCHAR(191) NOT NULL,
    `orgId` VARCHAR(191) NOT NULL,
    `automationId` VARCHAR(191) NOT NULL,
    `position` INTEGER NOT NULL,
    `delayMinutes` INTEGER NOT NULL DEFAULT 0,
    `mode` VARCHAR(8) NOT NULL DEFAULT 'template',
    `subject` VARCHAR(200) NOT NULL,
    `body` TEXT NOT NULL,
    `instructions` VARCHAR(600) NULL,

    UNIQUE INDEX `CrmAutomationStep_automationId_position_key`(`automationId`, `position`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `CrmAutomationRun` (
    `id` VARCHAR(191) NOT NULL,
    `orgId` VARCHAR(191) NOT NULL,
    `automationId` VARCHAR(191) NOT NULL,
    `contactId` VARCHAR(40) NOT NULL,
    `leadId` VARCHAR(40) NULL,
    `appointmentId` VARCHAR(40) NULL,
    `refKey` VARCHAR(60) NOT NULL,
    `status` VARCHAR(10) NOT NULL DEFAULT 'active',
    `currentStep` INTEGER NOT NULL DEFAULT 0,
    `nextAt` DATETIME(3) NULL,
    `stopReason` VARCHAR(40) NULL,
    `enrolledAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `endedAt` DATETIME(3) NULL,
    `enrolledById` VARCHAR(40) NULL,

    INDEX `CrmAutomationRun_status_nextAt_idx`(`status`, `nextAt`),
    INDEX `CrmAutomationRun_orgId_contactId_idx`(`orgId`, `contactId`),
    INDEX `CrmAutomationRun_orgId_automationId_status_idx`(`orgId`, `automationId`, `status`),
    UNIQUE INDEX `CrmAutomationRun_automationId_contactId_refKey_key`(`automationId`, `contactId`, `refKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `CrmAutomationSend` (
    `id` VARCHAR(191) NOT NULL,
    `orgId` VARCHAR(191) NOT NULL,
    `runId` VARCHAR(191) NOT NULL,
    `contactId` VARCHAR(40) NOT NULL,
    `stepPosition` INTEGER NOT NULL,
    `status` VARCHAR(16) NOT NULL,
    `toEmail` VARCHAR(190) NOT NULL,
    `subject` VARCHAR(200) NOT NULL,
    `body` TEXT NOT NULL,
    `aiDrafted` BOOLEAN NOT NULL DEFAULT false,
    `skipReason` VARCHAR(60) NULL,
    `attempts` INTEGER NOT NULL DEFAULT 0,
    `error` VARCHAR(300) NULL,
    `approvedById` VARCHAR(40) NULL,
    `approvedAt` DATETIME(3) NULL,
    `sentAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `CrmAutomationSend_orgId_status_createdAt_idx`(`orgId`, `status`, `createdAt`),
    INDEX `CrmAutomationSend_status_updatedAt_idx`(`status`, `updatedAt`),
    INDEX `CrmAutomationSend_contactId_sentAt_idx`(`contactId`, `sentAt`),
    UNIQUE INDEX `CrmAutomationSend_runId_stepPosition_key`(`runId`, `stepPosition`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `CrmAutomation` ADD CONSTRAINT `CrmAutomation_orgId_fkey` FOREIGN KEY (`orgId`) REFERENCES `Organization`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `CrmAutomationStep` ADD CONSTRAINT `CrmAutomationStep_automationId_fkey` FOREIGN KEY (`automationId`) REFERENCES `CrmAutomation`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `CrmAutomationRun` ADD CONSTRAINT `CrmAutomationRun_orgId_fkey` FOREIGN KEY (`orgId`) REFERENCES `Organization`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `CrmAutomationRun` ADD CONSTRAINT `CrmAutomationRun_automationId_fkey` FOREIGN KEY (`automationId`) REFERENCES `CrmAutomation`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `CrmAutomationSend` ADD CONSTRAINT `CrmAutomationSend_orgId_fkey` FOREIGN KEY (`orgId`) REFERENCES `Organization`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `CrmAutomationSend` ADD CONSTRAINT `CrmAutomationSend_runId_fkey` FOREIGN KEY (`runId`) REFERENCES `CrmAutomationRun`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

