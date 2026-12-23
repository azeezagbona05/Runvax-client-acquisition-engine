-- Queued enrichment jobs for saved lead lists. Additive only (new tables). Rollback: DROP TABLE EnrichmentItem; DROP TABLE EnrichmentJob;
CREATE TABLE `EnrichmentJob` (
  `id` VARCHAR(191) NOT NULL, `orgId` VARCHAR(191) NOT NULL, `listId` VARCHAR(191) NOT NULL, `createdById` VARCHAR(191) NOT NULL, `kind` VARCHAR(12) NOT NULL,
  `openKey` VARCHAR(120) NULL, `status` VARCHAR(10) NOT NULL DEFAULT 'queued', `total` INTEGER NOT NULL DEFAULT 0, `estimate` JSON NULL,
  `runAfter` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), `lockedUntil` DATETIME(3) NULL, `error` VARCHAR(300) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), `updatedAt` DATETIME(3) NOT NULL, `finishedAt` DATETIME(3) NULL,
  UNIQUE INDEX `EnrichmentJob_openKey_key`(`openKey`), INDEX `EnrichmentJob_status_runAfter_idx`(`status`, `runAfter`), INDEX `EnrichmentJob_orgId_listId_idx`(`orgId`, `listId`), PRIMARY KEY (`id`),
  CONSTRAINT `EnrichmentJob_listId_fkey` FOREIGN KEY (`listId`) REFERENCES `LeadList`(`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE TABLE `EnrichmentItem` (
  `id` VARCHAR(191) NOT NULL, `jobId` VARCHAR(191) NOT NULL, `orgId` VARCHAR(191) NOT NULL, `itemId` VARCHAR(191) NOT NULL, `status` VARCHAR(8) NOT NULL DEFAULT 'pending',
  `attempts` INTEGER NOT NULL DEFAULT 0, `outcome` VARCHAR(12) NULL, `result` JSON NULL, `error` VARCHAR(300) NULL, `updatedAt` DATETIME(3) NOT NULL,
  UNIQUE INDEX `EnrichmentItem_jobId_itemId_key`(`jobId`, `itemId`), INDEX `EnrichmentItem_jobId_status_idx`(`jobId`, `status`), PRIMARY KEY (`id`),
  CONSTRAINT `EnrichmentItem_jobId_fkey` FOREIGN KEY (`jobId`) REFERENCES `EnrichmentJob`(`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
