-- Growth Command Centre Phase 5: recommendations taken on, with their before-value. Additive only: one new table.
-- Rollback: DROP TABLE `GrowthAction`;
-- CreateTable
CREATE TABLE `GrowthAction` (
    `id` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `title` VARCHAR(300) NOT NULL,
    `metric` VARCHAR(220) NOT NULL,
    `baseline` DOUBLE NULL,
    `status` VARCHAR(10) NOT NULL DEFAULT 'open',
    `doneAt` DATETIME(3) NULL,
    `createdBy` VARCHAR(191) NOT NULL,

    INDEX `GrowthAction_status_idx`(`status`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

