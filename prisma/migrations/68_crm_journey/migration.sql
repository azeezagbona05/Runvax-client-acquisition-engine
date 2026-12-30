-- CRM customer journey: notifications, stage history, extra email/phone per contact, qualification answers, full chat history, automation actions, next-step decisions.
-- Additive only. Apply BEFORE deploying the code (after 67_launch_hardening). Existing rows are not changed.
ALTER TABLE `CrmLead`
  ADD COLUMN `answers` JSON NULL,
  ADD COLUMN `qualifiedById` VARCHAR(40) NULL,
  ADD COLUMN `qualifiedAt` DATETIME(3) NULL;
ALTER TABLE `CrmOpportunity` ADD COLUMN `wonEffects` JSON NULL;
ALTER TABLE `CrmAutomationStep` ADD COLUMN `config` JSON NULL;
ALTER TABLE `CrmAutomationRun` ADD COLUMN `opportunityId` VARCHAR(40) NULL;
CREATE TABLE `CrmStageChange` (
  `id` VARCHAR(191) NOT NULL,
  `orgId` VARCHAR(191) NOT NULL,
  `opportunityId` VARCHAR(191) NOT NULL,
  `pipelineId` VARCHAR(40) NOT NULL,
  `fromStageId` VARCHAR(40) NULL,
  `fromName` VARCHAR(60) NULL,
  `toStageId` VARCHAR(40) NOT NULL,
  `toName` VARCHAR(60) NOT NULL,
  `toKind` VARCHAR(5) NOT NULL,
  `lostReason` VARCHAR(300) NULL,
  `actorId` VARCHAR(40) NULL,
  `at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  INDEX `CrmStageChange_opportunityId_at_idx`(`opportunityId`, `at`),
  INDEX `CrmStageChange_orgId_at_idx`(`orgId`, `at`),
  PRIMARY KEY (`id`),
  CONSTRAINT `CrmStageChange_orgId_fkey` FOREIGN KEY (`orgId`) REFERENCES `Organization`(`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `CrmStageChange_opportunityId_fkey` FOREIGN KEY (`opportunityId`) REFERENCES `CrmOpportunity`(`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE TABLE `CrmContactIdentity` (
  `id` VARCHAR(191) NOT NULL,
  `orgId` VARCHAR(191) NOT NULL,
  `contactId` VARCHAR(191) NOT NULL,
  `kind` VARCHAR(5) NOT NULL,
  `value` VARCHAR(190) NOT NULL,
  `norm` VARCHAR(190) NOT NULL,
  `createdById` VARCHAR(40) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE INDEX `CrmContactIdentity_orgId_kind_norm_key`(`orgId`, `kind`, `norm`),
  INDEX `CrmContactIdentity_contactId_idx`(`contactId`),
  PRIMARY KEY (`id`),
  CONSTRAINT `CrmContactIdentity_orgId_fkey` FOREIGN KEY (`orgId`) REFERENCES `Organization`(`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `CrmContactIdentity_contactId_fkey` FOREIGN KEY (`contactId`) REFERENCES `CrmContact`(`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE TABLE `CrmNotification` (
  `id` VARCHAR(191) NOT NULL,
  `orgId` VARCHAR(191) NOT NULL,
  `userId` VARCHAR(40) NOT NULL,
  `kind` VARCHAR(16) NOT NULL,
  `title` VARCHAR(200) NOT NULL,
  `body` VARCHAR(300) NULL,
  `href` VARCHAR(200) NOT NULL,
  `dedupeKey` VARCHAR(120) NOT NULL,
  `readAt` DATETIME(3) NULL,
  `emailedAt` DATETIME(3) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE INDEX `CrmNotification_orgId_userId_dedupeKey_key`(`orgId`, `userId`, `dedupeKey`),
  INDEX `CrmNotification_orgId_userId_readAt_createdAt_idx`(`orgId`, `userId`, `readAt`, `createdAt`),
  INDEX `CrmNotification_createdAt_idx`(`createdAt`),
  PRIMARY KEY (`id`),
  CONSTRAINT `CrmNotification_orgId_fkey` FOREIGN KEY (`orgId`) REFERENCES `Organization`(`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE TABLE `CrmNotificationPref` (
  `id` VARCHAR(191) NOT NULL,
  `orgId` VARCHAR(191) NOT NULL,
  `userId` VARCHAR(40) NOT NULL,
  `muted` JSON NULL,
  `email` JSON NULL,
  `updatedAt` DATETIME(3) NOT NULL,
  UNIQUE INDEX `CrmNotificationPref_orgId_userId_key`(`orgId`, `userId`),
  PRIMARY KEY (`id`),
  CONSTRAINT `CrmNotificationPref_orgId_fkey` FOREIGN KEY (`orgId`) REFERENCES `Organization`(`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE TABLE `CrmSuggestionDecision` (
  `id` VARCHAR(191) NOT NULL,
  `orgId` VARCHAR(191) NOT NULL,
  `contactId` VARCHAR(191) NOT NULL,
  `suggestionKey` VARCHAR(120) NOT NULL,
  `decision` VARCHAR(10) NOT NULL,
  `taskId` VARCHAR(40) NULL,
  `userId` VARCHAR(40) NOT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE INDEX `CrmSuggestionDecision_orgId_suggestionKey_key`(`orgId`, `suggestionKey`),
  INDEX `CrmSuggestionDecision_contactId_idx`(`contactId`),
  PRIMARY KEY (`id`),
  CONSTRAINT `CrmSuggestionDecision_orgId_fkey` FOREIGN KEY (`orgId`) REFERENCES `Organization`(`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `CrmSuggestionDecision_contactId_fkey` FOREIGN KEY (`contactId`) REFERENCES `CrmContact`(`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE TABLE `CustomAgentChatArchive` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `chatId` VARCHAR(191) NOT NULL,
  `r` VARCHAR(1) NOT NULL,
  `t` TEXT NOT NULL,
  `at` DATETIME(3) NOT NULL,
  `author` VARCHAR(40) NULL,
  `via` VARCHAR(8) NULL,
  INDEX `CustomAgentChatArchive_chatId_id_idx`(`chatId`, `id`),
  PRIMARY KEY (`id`),
  CONSTRAINT `CustomAgentChatArchive_chatId_fkey` FOREIGN KEY (`chatId`) REFERENCES `CustomAgentChat`(`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
