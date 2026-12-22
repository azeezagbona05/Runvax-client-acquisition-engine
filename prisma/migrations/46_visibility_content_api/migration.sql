-- Visibility Agent: central content library and the organization content API. Additive only (new tables). Rollback: DROP the tables below in reverse order.
CREATE TABLE `BlogPost` (
  `id` VARCHAR(191) NOT NULL, `orgId` VARCHAR(191) NOT NULL, `agentId` VARCHAR(40) NULL, `legacyPostId` VARCHAR(40) NULL,
  `title` VARCHAR(200) NOT NULL, `slug` VARCHAR(160) NOT NULL, `excerpt` VARCHAR(400) NOT NULL,
  `contentHtml` MEDIUMTEXT NOT NULL, `contentMarkdown` MEDIUMTEXT NULL, `seoTitle` VARCHAR(120) NULL, `metaDescription` VARCHAR(300) NULL,
  `canonicalUrl` VARCHAR(500) NULL, `primaryKeyword` VARCHAR(120) NULL, `secondaryKeywords` JSON NULL, `searchIntent` VARCHAR(20) NULL,
  `featuredImageUrl` VARCHAR(500) NULL, `featuredImageAlt` VARCHAR(200) NULL, `authorName` VARCHAR(120) NULL, `schemaJson` JSON NULL,
  `readingMinutes` INTEGER NOT NULL DEFAULT 1, `featured` BOOLEAN NOT NULL DEFAULT false, `status` VARCHAR(12) NOT NULL DEFAULT 'draft',
  `scheduledFor` DATETIME(3) NULL, `publishedAt` DATETIME(3) NULL, `source` VARCHAR(8) NOT NULL DEFAULT 'ai', `qualityReport` JSON NULL,
  `internalNotes` TEXT NULL, `createdById` VARCHAR(40) NULL, `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), `updatedAt` DATETIME(3) NOT NULL,
  UNIQUE INDEX `BlogPost_legacyPostId_key`(`legacyPostId`), UNIQUE INDEX `BlogPost_orgId_slug_key`(`orgId`, `slug`),
  INDEX `BlogPost_orgId_status_publishedAt_idx`(`orgId`, `status`, `publishedAt`), INDEX `BlogPost_orgId_status_scheduledFor_idx`(`orgId`, `status`, `scheduledFor`), INDEX `BlogPost_agentId_idx`(`agentId`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE TABLE `BlogCategory` (`id` VARCHAR(191) NOT NULL, `orgId` VARCHAR(191) NOT NULL, `slug` VARCHAR(80) NOT NULL, `name` VARCHAR(80) NOT NULL, UNIQUE INDEX `BlogCategory_orgId_slug_key`(`orgId`, `slug`), PRIMARY KEY (`id`)) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE TABLE `BlogTag` (`id` VARCHAR(191) NOT NULL, `orgId` VARCHAR(191) NOT NULL, `slug` VARCHAR(80) NOT NULL, `name` VARCHAR(80) NOT NULL, UNIQUE INDEX `BlogTag_orgId_slug_key`(`orgId`, `slug`), PRIMARY KEY (`id`)) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE TABLE `BlogPostCategory` (`postId` VARCHAR(191) NOT NULL, `categoryId` VARCHAR(191) NOT NULL, INDEX `BlogPostCategory_categoryId_idx`(`categoryId`), PRIMARY KEY (`postId`, `categoryId`)) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE TABLE `BlogPostTag` (`postId` VARCHAR(191) NOT NULL, `tagId` VARCHAR(191) NOT NULL, INDEX `BlogPostTag_tagId_idx`(`tagId`), PRIMARY KEY (`postId`, `tagId`)) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE TABLE `ContentApiKey` (
  `id` VARCHAR(191) NOT NULL, `orgId` VARCHAR(191) NOT NULL, `label` VARCHAR(80) NOT NULL, `prefix` VARCHAR(16) NOT NULL, `keyHash` VARCHAR(64) NOT NULL,
  `createdById` VARCHAR(40) NOT NULL, `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), `lastUsedAt` DATETIME(3) NULL, `revokedAt` DATETIME(3) NULL, `replacedById` VARCHAR(40) NULL,
  UNIQUE INDEX `ContentApiKey_keyHash_key`(`keyHash`), INDEX `ContentApiKey_orgId_revokedAt_idx`(`orgId`, `revokedAt`), PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE TABLE `ContentApiRequestLog` (
  `id` VARCHAR(191) NOT NULL, `orgId` VARCHAR(191) NOT NULL, `keyId` VARCHAR(191) NOT NULL, `method` VARCHAR(8) NOT NULL, `path` VARCHAR(200) NOT NULL,
  `status` INTEGER NOT NULL, `ms` INTEGER NOT NULL, `at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  INDEX `ContentApiRequestLog_keyId_at_idx`(`keyId`, `at`), INDEX `ContentApiRequestLog_orgId_at_idx`(`orgId`, `at`), PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
ALTER TABLE `BlogPost` ADD CONSTRAINT `BlogPost_orgId_fkey` FOREIGN KEY (`orgId`) REFERENCES `Organization`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `BlogCategory` ADD CONSTRAINT `BlogCategory_orgId_fkey` FOREIGN KEY (`orgId`) REFERENCES `Organization`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `BlogTag` ADD CONSTRAINT `BlogTag_orgId_fkey` FOREIGN KEY (`orgId`) REFERENCES `Organization`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `BlogPostCategory` ADD CONSTRAINT `BlogPostCategory_postId_fkey` FOREIGN KEY (`postId`) REFERENCES `BlogPost`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `BlogPostCategory` ADD CONSTRAINT `BlogPostCategory_categoryId_fkey` FOREIGN KEY (`categoryId`) REFERENCES `BlogCategory`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `BlogPostTag` ADD CONSTRAINT `BlogPostTag_postId_fkey` FOREIGN KEY (`postId`) REFERENCES `BlogPost`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `BlogPostTag` ADD CONSTRAINT `BlogPostTag_tagId_fkey` FOREIGN KEY (`tagId`) REFERENCES `BlogTag`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `ContentApiKey` ADD CONSTRAINT `ContentApiKey_orgId_fkey` FOREIGN KEY (`orgId`) REFERENCES `Organization`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `ContentApiRequestLog` ADD CONSTRAINT `ContentApiRequestLog_orgId_fkey` FOREIGN KEY (`orgId`) REFERENCES `Organization`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `ContentApiRequestLog` ADD CONSTRAINT `ContentApiRequestLog_keyId_fkey` FOREIGN KEY (`keyId`) REFERENCES `ContentApiKey`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
