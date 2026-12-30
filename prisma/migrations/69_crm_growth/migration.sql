-- CRM: saved filters, background imports, stage percentages, repeating tasks, company merge, follow-ups on WhatsApp and Telegram.
-- Additive only. Apply BEFORE deploying the code (after 68_crm_journey). Existing rows are not changed.
ALTER TABLE `CrmStage` ADD COLUMN `probability` INTEGER NULL;
ALTER TABLE `CrmContactTask`
  ADD COLUMN `repeatRule` JSON NULL,
  ADD COLUMN `previousId` VARCHAR(40) NULL;
CREATE UNIQUE INDEX `CrmContactTask_previousId_key` ON `CrmContactTask`(`previousId`);
ALTER TABLE `CrmCompany` ADD COLUMN `mergedIntoId` VARCHAR(40) NULL;
ALTER TABLE `CrmAutomationSend`
  ADD COLUMN `channel` VARCHAR(8) NULL,
  ADD COLUMN `payload` JSON NULL;
ALTER TABLE `WhatsAppContact` ADD COLUMN `optedOutAt` DATETIME(3) NULL;
ALTER TABLE `TelegramContact` ADD COLUMN `optedOutAt` DATETIME(3) NULL;
CREATE TABLE `CrmSavedFilter` (
  `id` VARCHAR(191) NOT NULL,
  `orgId` VARCHAR(191) NOT NULL,
  `userId` VARCHAR(40) NOT NULL,
  `entity` VARCHAR(16) NOT NULL,
  `name` VARCHAR(60) NOT NULL,
  `query` JSON NOT NULL,
  `shared` BOOLEAN NOT NULL DEFAULT false,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,
  UNIQUE INDEX `CrmSavedFilter_orgId_userId_entity_name_key`(`orgId`, `userId`, `entity`, `name`),
  INDEX `CrmSavedFilter_orgId_entity_shared_idx`(`orgId`, `entity`, `shared`),
  PRIMARY KEY (`id`),
  CONSTRAINT `CrmSavedFilter_orgId_fkey` FOREIGN KEY (`orgId`) REFERENCES `Organization`(`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE TABLE `CrmImport` (
  `id` VARCHAR(191) NOT NULL,
  `orgId` VARCHAR(191) NOT NULL,
  `userId` VARCHAR(40) NOT NULL,
  `status` VARCHAR(10) NOT NULL DEFAULT 'running',
  `csv` LONGTEXT NOT NULL,
  `options` JSON NOT NULL,
  `total` INTEGER NOT NULL,
  `done` INTEGER NOT NULL DEFAULT 0,
  `created` INTEGER NOT NULL DEFAULT 0,
  `matched` INTEGER NOT NULL DEFAULT 0,
  `newLeads` INTEGER NOT NULL DEFAULT 0,
  `problemCount` INTEGER NOT NULL DEFAULT 0,
  `problems` JSON NULL,
  `error` VARCHAR(300) NULL,
  `lockedAt` DATETIME(3) NULL,
  `finishedAt` DATETIME(3) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,
  INDEX `CrmImport_orgId_createdAt_idx`(`orgId`, `createdAt`),
  INDEX `CrmImport_status_updatedAt_idx`(`status`, `updatedAt`),
  PRIMARY KEY (`id`),
  CONSTRAINT `CrmImport_orgId_fkey` FOREIGN KEY (`orgId`) REFERENCES `Organization`(`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
