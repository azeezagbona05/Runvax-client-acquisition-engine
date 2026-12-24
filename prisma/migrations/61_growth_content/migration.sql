-- Growth Command Centre Phase 3: the content pipeline table. Additive only: one new table, nothing existing is touched.
-- Rollback: DROP TABLE `GrowthContent`;
-- CreateTable
CREATE TABLE `GrowthContent` (
    `id` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,
    `status` VARCHAR(16) NOT NULL DEFAULT 'idea',
    `keyword` VARCHAR(191) NOT NULL,
    `title` VARCHAR(191) NOT NULL,
    `slug` VARCHAR(120) NOT NULL,
    `description` VARCHAR(255) NOT NULL DEFAULT '',
    `tags` JSON NULL,
    `brief` JSON NULL,
    `body` LONGTEXT NULL,
    `checks` JSON NULL,
    `approvedBy` VARCHAR(191) NULL,
    `approvedAt` DATETIME(3) NULL,
    `prUrl` VARCHAR(300) NULL,
    `prOpenedAt` DATETIME(3) NULL,
    `createdBy` VARCHAR(191) NOT NULL,

    INDEX `GrowthContent_status_idx`(`status`),
    INDEX `GrowthContent_prOpenedAt_idx`(`prOpenedAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

