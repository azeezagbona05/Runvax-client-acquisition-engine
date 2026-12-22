-- Visibility Agent content pipeline: topics (with briefs) and the background job queue. Additive only (new tables). Rollback: DROP both tables.
CREATE TABLE `ContentOpportunity` (
  `id` VARCHAR(191) NOT NULL, `orgId` VARCHAR(191) NOT NULL, `agentId` VARCHAR(40) NULL, `topic` VARCHAR(200) NOT NULL, `keyword` VARCHAR(120) NOT NULL,
  `intent` VARCHAR(20) NOT NULL DEFAULT 'informational', `rationale` VARCHAR(400) NOT NULL, `source` VARCHAR(12) NOT NULL, `brief` JSON NULL,
  `status` VARCHAR(12) NOT NULL DEFAULT 'new', `postId` VARCHAR(40) NULL, `dedupeKey` VARCHAR(64) NOT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), `updatedAt` DATETIME(3) NOT NULL,
  UNIQUE INDEX `ContentOpportunity_orgId_dedupeKey_key`(`orgId`, `dedupeKey`), INDEX `ContentOpportunity_orgId_status_idx`(`orgId`, `status`), PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE TABLE `ContentJob` (
  `id` VARCHAR(191) NOT NULL, `orgId` VARCHAR(191) NOT NULL, `type` VARCHAR(12) NOT NULL, `openKey` VARCHAR(120) NULL, `status` VARCHAR(8) NOT NULL DEFAULT 'queued',
  `attempts` INTEGER NOT NULL DEFAULT 0, `runAfter` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), `lockedUntil` DATETIME(3) NULL, `payload` JSON NULL, `result` JSON NULL,
  `error` VARCHAR(300) NULL, `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), `updatedAt` DATETIME(3) NOT NULL,
  UNIQUE INDEX `ContentJob_openKey_key`(`openKey`), INDEX `ContentJob_status_runAfter_idx`(`status`, `runAfter`), INDEX `ContentJob_orgId_status_idx`(`orgId`, `status`), PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
ALTER TABLE `ContentOpportunity` ADD CONSTRAINT `ContentOpportunity_orgId_fkey` FOREIGN KEY (`orgId`) REFERENCES `Organization`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `ContentJob` ADD CONSTRAINT `ContentJob_orgId_fkey` FOREIGN KEY (`orgId`) REFERENCES `Organization`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
