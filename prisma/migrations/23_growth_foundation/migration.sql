-- Growth Command Centre foundation: page views and signup attribution. Additive only (new tables; no change to existing ones).

CREATE TABLE `GrowthVisit` (
    `id` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `day` VARCHAR(10) NOT NULL,
    `visitor` VARCHAR(32) NOT NULL,
    `path` VARCHAR(191) NOT NULL,
    `channel` VARCHAR(16) NOT NULL,
    `isEntry` BOOLEAN NOT NULL DEFAULT false,
    `referrerHost` VARCHAR(191) NULL,
    `utmSource` VARCHAR(100) NULL,
    `utmMedium` VARCHAR(100) NULL,
    `utmCampaign` VARCHAR(100) NULL,

    INDEX `GrowthVisit_createdAt_idx`(`createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `GrowthAttribution` (
    `userId` VARCHAR(191) NOT NULL,
    `firstChannel` VARCHAR(16) NOT NULL,
    `firstLandingPath` VARCHAR(191) NOT NULL,
    `firstReferrerHost` VARCHAR(191) NULL,
    `firstCampaign` VARCHAR(100) NULL,
    `firstAt` DATETIME(3) NOT NULL,
    `lastChannel` VARCHAR(16) NOT NULL,
    `lastLandingPath` VARCHAR(191) NOT NULL,
    `lastReferrerHost` VARCHAR(191) NULL,
    `lastCampaign` VARCHAR(100) NULL,
    `lastAt` DATETIME(3) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `GrowthAttribution_createdAt_idx`(`createdAt`),
    PRIMARY KEY (`userId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `GrowthAttribution` ADD CONSTRAINT `GrowthAttribution_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
