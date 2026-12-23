-- Telegram Bot Studio: org-owned bots, the webhook inbox and contacts. Additive only (three new tables, nothing existing is touched).
-- Rollback: DROP TABLE TelegramContact; DROP TABLE TelegramUpdate; DROP TABLE TelegramBot; (in that order). The per-agent Telegram connection is not affected.
CREATE TABLE `TelegramBot` (
  `id` VARCHAR(191) NOT NULL,
  `orgId` VARCHAR(191) NOT NULL,
  `name` VARCHAR(120) NOT NULL,
  `telegramBotId` VARCHAR(20) NULL,
  `username` VARCHAR(64) NULL,
  `firstName` VARCHAR(120) NULL,
  `sealedToken` TEXT NULL,
  `webhookSecret` TEXT NULL,
  `assignedAgentId` VARCHAR(40) NULL,
  `status` VARCHAR(14) NOT NULL DEFAULT 'pending',
  `webhookStatus` VARCHAR(8) NOT NULL DEFAULT 'none',
  `config` JSON NULL,
  `connectedById` VARCHAR(40) NULL,
  `connectedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `activatedAt` DATETIME(3) NULL,
  `lastWebhookAt` DATETIME(3) NULL,
  `lastMessageAt` DATETIME(3) NULL,
  `lastErrorAt` DATETIME(3) NULL,
  `lastErrorCode` VARCHAR(40) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,
  `deletedAt` DATETIME(3) NULL,
  UNIQUE INDEX `TelegramBot_telegramBotId_key`(`telegramBotId`),
  INDEX `TelegramBot_orgId_status_idx`(`orgId`, `status`),
  INDEX `TelegramBot_assignedAgentId_idx`(`assignedAgentId`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `TelegramUpdate` (
  `id` VARCHAR(191) NOT NULL,
  `botId` VARCHAR(191) NOT NULL,
  `updateId` VARCHAR(20) NOT NULL,
  `chatId` VARCHAR(20) NULL,
  `status` VARCHAR(10) NOT NULL DEFAULT 'new',
  `attempts` INTEGER NOT NULL DEFAULT 0,
  `nextAttemptAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `lockedAt` DATETIME(3) NULL,
  `payload` JSON NOT NULL,
  `reply` TEXT NULL,
  `lastError` VARCHAR(300) NULL,
  `receivedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `processedAt` DATETIME(3) NULL,
  UNIQUE INDEX `TelegramUpdate_botId_updateId_key`(`botId`, `updateId`),
  INDEX `TelegramUpdate_status_nextAttemptAt_idx`(`status`, `nextAttemptAt`),
  INDEX `TelegramUpdate_botId_chatId_status_idx`(`botId`, `chatId`, `status`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `TelegramContact` (
  `id` VARCHAR(191) NOT NULL,
  `orgId` VARCHAR(191) NOT NULL,
  `botId` VARCHAR(191) NOT NULL,
  `telegramUserId` VARCHAR(20) NOT NULL,
  `username` VARCHAR(64) NULL,
  `firstName` VARCHAR(120) NULL,
  `lastName` VARCHAR(120) NULL,
  `languageCode` VARCHAR(12) NULL,
  `isBlocked` BOOLEAN NOT NULL DEFAULT false,
  `firstSeenAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `lastSeenAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE INDEX `TelegramContact_botId_telegramUserId_key`(`botId`, `telegramUserId`),
  INDEX `TelegramContact_orgId_lastSeenAt_idx`(`orgId`, `lastSeenAt`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `TelegramUpdate` ADD CONSTRAINT `TelegramUpdate_botId_fkey` FOREIGN KEY (`botId`) REFERENCES `TelegramBot`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `TelegramContact` ADD CONSTRAINT `TelegramContact_botId_fkey` FOREIGN KEY (`botId`) REFERENCES `TelegramBot`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
