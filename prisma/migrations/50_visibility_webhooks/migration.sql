-- Visibility Agent signed webhooks. Additive only (new tables). Rollback: DROP ContentWebhookDelivery, then ContentWebhook.
CREATE TABLE `ContentWebhook` (
  `id` VARCHAR(191) NOT NULL, `orgId` VARCHAR(191) NOT NULL, `url` VARCHAR(500) NOT NULL, `events` JSON NOT NULL, `secret` TEXT NOT NULL, `prevSecret` TEXT NULL, `prevSecretUntil` DATETIME(3) NULL,
  `status` VARCHAR(10) NOT NULL DEFAULT 'active', `failureStreak` INTEGER NOT NULL DEFAULT 0, `disabledReason` VARCHAR(200) NULL, `lastDeliveryAt` DATETIME(3) NULL, `lastStatus` INTEGER NULL,
  `createdById` VARCHAR(40) NOT NULL, `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), `updatedAt` DATETIME(3) NOT NULL,
  INDEX `ContentWebhook_orgId_status_idx`(`orgId`, `status`), PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE TABLE `ContentWebhookDelivery` (
  `id` VARCHAR(191) NOT NULL, `orgId` VARCHAR(191) NOT NULL, `webhookId` VARCHAR(191) NOT NULL, `eventKey` VARCHAR(120) NOT NULL, `type` VARCHAR(24) NOT NULL, `postId` VARCHAR(40) NULL, `payload` JSON NOT NULL,
  `status` VARCHAR(10) NOT NULL DEFAULT 'pending', `attempts` INTEGER NOT NULL DEFAULT 0, `nextAttemptAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), `lockedUntil` DATETIME(3) NULL, `lastAttemptAt` DATETIME(3) NULL,
  `responseStatus` INTEGER NULL, `error` VARCHAR(300) NULL, `durationMs` INTEGER NULL, `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), `deliveredAt` DATETIME(3) NULL,
  UNIQUE INDEX `ContentWebhookDelivery_webhookId_eventKey_key`(`webhookId`, `eventKey`), INDEX `ContentWebhookDelivery_status_nextAttemptAt_idx`(`status`, `nextAttemptAt`),
  INDEX `ContentWebhookDelivery_webhookId_createdAt_idx`(`webhookId`, `createdAt`), INDEX `ContentWebhookDelivery_orgId_createdAt_idx`(`orgId`, `createdAt`), PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
ALTER TABLE `ContentWebhook` ADD CONSTRAINT `ContentWebhook_orgId_fkey` FOREIGN KEY (`orgId`) REFERENCES `Organization`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `ContentWebhookDelivery` ADD CONSTRAINT `ContentWebhookDelivery_orgId_fkey` FOREIGN KEY (`orgId`) REFERENCES `Organization`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `ContentWebhookDelivery` ADD CONSTRAINT `ContentWebhookDelivery_webhookId_fkey` FOREIGN KEY (`webhookId`) REFERENCES `ContentWebhook`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
