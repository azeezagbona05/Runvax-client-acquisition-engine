-- Saved lead lists (organization-owned). Additive only (new tables). Rollback: DROP TABLE LeadListItem; DROP TABLE LeadList;
CREATE TABLE `LeadList` (
  `id` VARCHAR(191) NOT NULL, `orgId` VARCHAR(191) NOT NULL, `createdById` VARCHAR(191) NOT NULL, `name` VARCHAR(120) NOT NULL, `nameKey` VARCHAR(120) NOT NULL,
  `description` VARCHAR(300) NULL, `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), `updatedAt` DATETIME(3) NOT NULL,
  UNIQUE INDEX `LeadList_orgId_nameKey_key`(`orgId`, `nameKey`), INDEX `LeadList_orgId_updatedAt_idx`(`orgId`, `updatedAt`), PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE TABLE `LeadListItem` (
  `id` VARCHAR(191) NOT NULL, `listId` VARCHAR(191) NOT NULL, `orgId` VARCHAR(191) NOT NULL, `addedById` VARCHAR(191) NOT NULL, `kind` VARCHAR(10) NOT NULL, `dedupeKey` VARCHAR(191) NOT NULL,
  `name` VARCHAR(160) NOT NULL, `title` VARCHAR(160) NULL, `company` VARCHAR(160) NULL, `domain` VARCHAR(190) NULL, `website` VARCHAR(255) NULL, `email` VARCHAR(190) NULL,
  `emailStatus` VARCHAR(16) NULL, `emailBasis` VARCHAR(12) NULL, `phone` VARCHAR(40) NULL, `address` VARCHAR(255) NULL, `linkedinUrl` VARCHAR(255) NULL,
  `source` VARCHAR(24) NOT NULL, `sourceRef` VARCHAR(120) NULL, `tags` JSON NULL, `assigneeId` VARCHAR(191) NULL,
  `discoveredAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), `updatedAt` DATETIME(3) NOT NULL,
  UNIQUE INDEX `LeadListItem_listId_dedupeKey_key`(`listId`, `dedupeKey`), INDEX `LeadListItem_orgId_idx`(`orgId`), INDEX `LeadListItem_listId_name_idx`(`listId`, `name`), PRIMARY KEY (`id`),
  CONSTRAINT `LeadListItem_listId_fkey` FOREIGN KEY (`listId`) REFERENCES `LeadList`(`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
