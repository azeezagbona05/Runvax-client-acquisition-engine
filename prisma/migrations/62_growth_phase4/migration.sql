-- Growth Command Centre Phase 4: AI visibility checks, link register, social drafts, campaigns, automation log. Additive only: six new tables, nothing existing is touched.
-- Rollback: DROP TABLE `GrowthRun`, `GrowthCampaign`, `GrowthSocialPost`, `GrowthLink`, `GrowthAiCheck`, `GrowthPrompt`;
-- CreateTable
CREATE TABLE `GrowthPrompt` (
    `id` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `text` VARCHAR(300) NOT NULL,
    `active` BOOLEAN NOT NULL DEFAULT true,

    UNIQUE INDEX `GrowthPrompt_text_key`(`text`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `GrowthAiCheck` (
    `id` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `prompt` VARCHAR(300) NOT NULL,
    `model` VARCHAR(40) NOT NULL,
    `mentioned` BOOLEAN NOT NULL,
    `brands` JSON NOT NULL,
    `answer` TEXT NOT NULL,
    `runId` VARCHAR(40) NULL,

    INDEX `GrowthAiCheck_createdAt_idx`(`createdAt`),
    INDEX `GrowthAiCheck_prompt_idx`(`prompt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `GrowthLink` (
    `id` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,
    `domain` VARCHAR(191) NOT NULL,
    `url` VARCHAR(500) NOT NULL,
    `target` VARCHAR(191) NOT NULL DEFAULT '/',
    `kind` VARCHAR(16) NOT NULL DEFAULT 'other',
    `status` VARCHAR(12) NOT NULL DEFAULT 'idea',
    `notes` TEXT NULL,
    `lastCheckedAt` DATETIME(3) NULL,
    `foundOnPage` BOOLEAN NULL,

    INDEX `GrowthLink_status_idx`(`status`),
    INDEX `GrowthLink_domain_idx`(`domain`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `GrowthSocialPost` (
    `id` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,
    `channel` VARCHAR(16) NOT NULL,
    `body` TEXT NOT NULL,
    `sourceSlug` VARCHAR(120) NULL,
    `link` VARCHAR(400) NULL,
    `status` VARCHAR(10) NOT NULL DEFAULT 'draft',
    `postedAt` DATETIME(3) NULL,
    `postedUrl` VARCHAR(400) NULL,

    INDEX `GrowthSocialPost_status_idx`(`status`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `GrowthCampaign` (
    `id` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,
    `name` VARCHAR(120) NOT NULL,
    `channel` VARCHAR(16) NOT NULL,
    `utmSource` VARCHAR(100) NOT NULL,
    `utmMedium` VARCHAR(100) NOT NULL,
    `utmCampaign` VARCHAR(100) NOT NULL,
    `status` VARCHAR(10) NOT NULL DEFAULT 'active',
    `spendCents` INTEGER NOT NULL DEFAULT 0,
    `notes` TEXT NULL,

    UNIQUE INDEX `GrowthCampaign_utmCampaign_key`(`utmCampaign`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `GrowthRun` (
    `id` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `automation` VARCHAR(32) NOT NULL,
    `trigger` VARCHAR(10) NOT NULL,
    `status` VARCHAR(10) NOT NULL,
    `summary` VARCHAR(300) NOT NULL,
    `detail` JSON NULL,
    `ms` INTEGER NOT NULL DEFAULT 0,
    `aiCalls` INTEGER NOT NULL DEFAULT 0,

    INDEX `GrowthRun_automation_createdAt_idx`(`automation`, `createdAt`),
    INDEX `GrowthRun_createdAt_idx`(`createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

