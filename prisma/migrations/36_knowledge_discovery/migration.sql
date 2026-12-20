-- AlterTable
ALTER TABLE `KnowledgeSource` ADD COLUMN `config` JSON NULL,
    ADD COLUMN `lastScanAt` DATETIME(3) NULL,
    ADD COLUMN `lastSuccessAt` DATETIME(3) NULL,
    ADD COLUMN `nextScanAt` DATETIME(3) NULL,
    ADD COLUMN `orgId` VARCHAR(191) NULL;

-- AlterTable
ALTER TABLE `KnowledgeChunk` ADD COLUMN `contentHash` VARCHAR(64) NULL,
    ADD COLUMN `facet` VARCHAR(16) NULL,
    ADD COLUMN `orgId` VARCHAR(191) NULL,
    ADD COLUMN `pageId` VARCHAR(191) NULL,
    ADD COLUMN `sourceUrl` VARCHAR(1000) NULL;

-- CreateTable
CREATE TABLE `KnowledgePage` (
    `id` VARCHAR(191) NOT NULL,
    `sourceId` VARCHAR(191) NOT NULL,
    `orgId` VARCHAR(191) NULL,
    `url` VARCHAR(1000) NOT NULL,
    `canonicalUrl` VARCHAR(1000) NOT NULL,
    `urlHash` VARCHAR(64) NOT NULL,
    `title` VARCHAR(300) NULL,
    `status` VARCHAR(16) NOT NULL DEFAULT 'queued',
    `httpStatus` INTEGER NULL,
    `discoveredVia` VARCHAR(8) NOT NULL DEFAULT 'link',
    `priority` INTEGER NOT NULL DEFAULT 0,
    `contentHash` VARCHAR(64) NULL,
    `processedHash` VARCHAR(64) NULL,
    `facet` VARCHAR(16) NULL,
    `etag` VARCHAR(200) NULL,
    `lastModified` VARCHAR(64) NULL,
    `sitemapLastmod` DATETIME(3) NULL,
    `lastFetchedAt` DATETIME(3) NULL,
    `lastSuccessAt` DATETIME(3) NULL,
    `lastChangedAt` DATETIME(3) NULL,
    `failCount` INTEGER NOT NULL DEFAULT 0,
    `error` VARCHAR(300) NULL,
    `excluded` BOOLEAN NOT NULL DEFAULT false,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `KnowledgePage_orgId_sourceId_idx`(`orgId`, `sourceId`),
    INDEX `KnowledgePage_sourceId_status_idx`(`sourceId`, `status`),
    UNIQUE INDEX `KnowledgePage_sourceId_urlHash_key`(`sourceId`, `urlHash`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `KnowledgeFact` (
    `id` VARCHAR(191) NOT NULL,
    `sourceId` VARCHAR(191) NOT NULL,
    `orgId` VARCHAR(191) NULL,
    `pageId` VARCHAR(191) NULL,
    `type` VARCHAR(24) NOT NULL,
    `subject` VARCHAR(160) NULL,
    `value` JSON NOT NULL,
    `evidence` VARCHAR(600) NOT NULL,
    `sourceUrl` VARCHAR(1000) NULL,
    `origin` VARCHAR(8) NOT NULL DEFAULT 'website',
    `status` VARCHAR(12) NOT NULL DEFAULT 'active',
    `conflictKey` VARCHAR(200) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `KnowledgeFact_orgId_type_idx`(`orgId`, `type`),
    INDEX `KnowledgeFact_sourceId_status_idx`(`sourceId`, `status`),
    INDEX `KnowledgeFact_pageId_idx`(`pageId`),
    INDEX `KnowledgeFact_orgId_conflictKey_idx`(`orgId`, `conflictKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `KnowledgeScan` (
    `id` VARCHAR(191) NOT NULL,
    `sourceId` VARCHAR(191) NOT NULL,
    `orgId` VARCHAR(191) NULL,
    `trigger` VARCHAR(10) NOT NULL,
    `status` VARCHAR(8) NOT NULL DEFAULT 'running',
    `startedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `finishedAt` DATETIME(3) NULL,
    `discovered` INTEGER NOT NULL DEFAULT 0,
    `processed` INTEGER NOT NULL DEFAULT 0,
    `failed` INTEGER NOT NULL DEFAULT 0,
    `changed` INTEGER NOT NULL DEFAULT 0,
    `removed` INTEGER NOT NULL DEFAULT 0,
    `error` VARCHAR(300) NULL,
    `notes` JSON NULL,

    INDEX `KnowledgeScan_sourceId_startedAt_idx`(`sourceId`, `startedAt`),
    INDEX `KnowledgeScan_orgId_idx`(`orgId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `KnowledgeJob` (
    `id` VARCHAR(191) NOT NULL,
    `sourceId` VARCHAR(191) NOT NULL,
    `orgId` VARCHAR(191) NULL,
    `type` VARCHAR(12) NOT NULL,
    `scanId` VARCHAR(191) NULL,
    `payload` JSON NULL,
    `status` VARCHAR(8) NOT NULL DEFAULT 'queued',
    `attempts` INTEGER NOT NULL DEFAULT 0,
    `runAfter` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `lockedUntil` DATETIME(3) NULL,
    `error` VARCHAR(300) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `KnowledgeJob_status_runAfter_idx`(`status`, `runAfter`),
    INDEX `KnowledgeJob_sourceId_status_idx`(`sourceId`, `status`),
    INDEX `KnowledgeJob_orgId_idx`(`orgId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateIndex
CREATE INDEX `KnowledgeSource_orgId_idx` ON `KnowledgeSource`(`orgId`);

-- CreateIndex
CREATE INDEX `KnowledgeSource_kind_nextScanAt_idx` ON `KnowledgeSource`(`kind`, `nextScanAt`);

-- CreateIndex
CREATE INDEX `KnowledgeChunk_orgId_sourceId_idx` ON `KnowledgeChunk`(`orgId`, `sourceId`);

-- CreateIndex
CREATE INDEX `KnowledgeChunk_pageId_idx` ON `KnowledgeChunk`(`pageId`);

-- AddForeignKey
ALTER TABLE `KnowledgeChunk` ADD CONSTRAINT `KnowledgeChunk_pageId_fkey` FOREIGN KEY (`pageId`) REFERENCES `KnowledgePage`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `KnowledgePage` ADD CONSTRAINT `KnowledgePage_sourceId_fkey` FOREIGN KEY (`sourceId`) REFERENCES `KnowledgeSource`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `KnowledgeFact` ADD CONSTRAINT `KnowledgeFact_sourceId_fkey` FOREIGN KEY (`sourceId`) REFERENCES `KnowledgeSource`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `KnowledgeFact` ADD CONSTRAINT `KnowledgeFact_pageId_fkey` FOREIGN KEY (`pageId`) REFERENCES `KnowledgePage`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `KnowledgeScan` ADD CONSTRAINT `KnowledgeScan_sourceId_fkey` FOREIGN KEY (`sourceId`) REFERENCES `KnowledgeSource`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `KnowledgeJob` ADD CONSTRAINT `KnowledgeJob_sourceId_fkey` FOREIGN KEY (`sourceId`) REFERENCES `KnowledgeSource`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

