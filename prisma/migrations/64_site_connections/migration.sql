-- Websites connected to an organization, and what each one did with each article. Adds tables only.
CREATE TABLE `SiteConnection` (
  `id` VARCHAR(191) NOT NULL, `orgId` VARCHAR(191) NOT NULL, `platform` VARCHAR(16) NOT NULL, `siteUrl` VARCHAR(300) NOT NULL, `name` VARCHAR(120) NOT NULL,
  `keyId` VARCHAR(40) NOT NULL, `webhookId` VARCHAR(40) NULL, `version` VARCHAR(20) NULL, `status` VARCHAR(14) NOT NULL DEFAULT 'active',
  `lastSeenAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE INDEX `SiteConnection_orgId_siteUrl_key`(`orgId`, `siteUrl`), PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE TABLE `SitePublication` (
  `id` VARCHAR(191) NOT NULL, `orgId` VARCHAR(191) NOT NULL, `connectionId` VARCHAR(191) NOT NULL, `postId` VARCHAR(40) NOT NULL, `remoteId` VARCHAR(64) NULL, `url` VARCHAR(500) NULL,
  `status` VARCHAR(12) NOT NULL, `error` VARCHAR(300) NULL, `updatedAt` DATETIME(3) NOT NULL, `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE INDEX `SitePublication_connectionId_postId_key`(`connectionId`, `postId`), INDEX `SitePublication_orgId_postId_idx`(`orgId`, `postId`), PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
ALTER TABLE `SiteConnection` ADD CONSTRAINT `SiteConnection_orgId_fkey` FOREIGN KEY (`orgId`) REFERENCES `Organization`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `SitePublication` ADD CONSTRAINT `SitePublication_connectionId_fkey` FOREIGN KEY (`connectionId`) REFERENCES `SiteConnection`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
