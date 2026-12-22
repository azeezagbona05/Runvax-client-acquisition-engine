-- Visibility Agent SEO intelligence and keywords. Additive only (new tables). Rollback: DROP SeoPage, SeoAudit, SeoIssue, Keyword (in that order).
CREATE TABLE `SeoAudit` (
  `id` VARCHAR(191) NOT NULL, `orgId` VARCHAR(191) NOT NULL, `siteUrl` VARCHAR(255) NOT NULL, `status` VARCHAR(8) NOT NULL DEFAULT 'running', `stage` VARCHAR(10) NOT NULL DEFAULT 'discover',
  `trigger` VARCHAR(10) NOT NULL DEFAULT 'manual', `maxPages` INTEGER NOT NULL DEFAULT 60, `pagesFound` INTEGER NOT NULL DEFAULT 0, `pagesChecked` INTEGER NOT NULL DEFAULT 0, `pagesFailed` INTEGER NOT NULL DEFAULT 0,
  `score` INTEGER NULL, `summary` JSON NULL, `error` VARCHAR(300) NULL, `startedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), `finishedAt` DATETIME(3) NULL, `updatedAt` DATETIME(3) NOT NULL,
  INDEX `SeoAudit_orgId_startedAt_idx`(`orgId`, `startedAt`), PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE TABLE `SeoPage` (
  `id` VARCHAR(191) NOT NULL, `orgId` VARCHAR(191) NOT NULL, `auditId` VARCHAR(191) NOT NULL, `url` VARCHAR(1000) NOT NULL, `urlHash` VARCHAR(64) NOT NULL, `inSitemap` BOOLEAN NOT NULL DEFAULT false,
  `status` VARCHAR(8) NOT NULL DEFAULT 'queued', `httpStatus` INTEGER NULL, `facts` JSON NULL, `error` VARCHAR(200) NULL, `fetchedAt` DATETIME(3) NULL,
  UNIQUE INDEX `SeoPage_auditId_urlHash_key`(`auditId`, `urlHash`), INDEX `SeoPage_auditId_status_idx`(`auditId`, `status`), INDEX `SeoPage_orgId_idx`(`orgId`), PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE TABLE `SeoIssue` (
  `id` VARCHAR(191) NOT NULL, `orgId` VARCHAR(191) NOT NULL, `fingerprint` VARCHAR(40) NOT NULL, `code` VARCHAR(32) NOT NULL, `severity` VARCHAR(8) NOT NULL, `url` VARCHAR(1000) NULL,
  `detail` VARCHAR(500) NOT NULL, `fix` VARCHAR(500) NOT NULL, `status` VARCHAR(10) NOT NULL DEFAULT 'open', `firstSeenAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `lastSeenAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), `fixedAt` DATETIME(3) NULL, `lastAuditId` VARCHAR(40) NULL,
  UNIQUE INDEX `SeoIssue_orgId_fingerprint_key`(`orgId`, `fingerprint`), INDEX `SeoIssue_orgId_status_severity_idx`(`orgId`, `status`, `severity`), PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE TABLE `Keyword` (
  `id` VARCHAR(191) NOT NULL, `orgId` VARCHAR(191) NOT NULL, `phrase` VARCHAR(120) NOT NULL, `phraseKey` VARCHAR(40) NOT NULL, `intent` VARCHAR(14) NOT NULL DEFAULT 'informational',
  `kind` VARCHAR(8) NOT NULL DEFAULT 'head', `source` VARCHAR(8) NOT NULL, `status` VARCHAR(10) NOT NULL DEFAULT 'suggested', `coverage` VARCHAR(8) NOT NULL DEFAULT 'unknown',
  `mappedUrl` VARCHAR(1000) NULL, `mappedPostId` VARCHAR(40) NULL, `note` VARCHAR(300) NULL, `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), `updatedAt` DATETIME(3) NOT NULL,
  UNIQUE INDEX `Keyword_orgId_phraseKey_key`(`orgId`, `phraseKey`), INDEX `Keyword_orgId_status_coverage_idx`(`orgId`, `status`, `coverage`), PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
ALTER TABLE `SeoAudit` ADD CONSTRAINT `SeoAudit_orgId_fkey` FOREIGN KEY (`orgId`) REFERENCES `Organization`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `SeoPage` ADD CONSTRAINT `SeoPage_orgId_fkey` FOREIGN KEY (`orgId`) REFERENCES `Organization`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `SeoPage` ADD CONSTRAINT `SeoPage_auditId_fkey` FOREIGN KEY (`auditId`) REFERENCES `SeoAudit`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `SeoIssue` ADD CONSTRAINT `SeoIssue_orgId_fkey` FOREIGN KEY (`orgId`) REFERENCES `Organization`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `Keyword` ADD CONSTRAINT `Keyword_orgId_fkey` FOREIGN KEY (`orgId`) REFERENCES `Organization`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
