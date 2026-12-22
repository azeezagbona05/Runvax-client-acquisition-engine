-- Domains & DNS. Additive only (two new tables). Rollback: DROP OrgDnsRecord, then OrgDomain.
CREATE TABLE `OrgDomain` (
  `id` VARCHAR(191) NOT NULL, `orgId` VARCHAR(191) NOT NULL, `name` VARCHAR(253) NOT NULL, `mode` VARCHAR(10) NOT NULL DEFAULT 'external', `status` VARCHAR(10) NOT NULL DEFAULT 'pending',
  `verifyToken` VARCHAR(40) NOT NULL, `verifiedAt` DATETIME(3) NULL, `lastCheckedAt` DATETIME(3) NULL, `createdById` VARCHAR(40) NOT NULL, `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE INDEX `OrgDomain_orgId_name_key`(`orgId`, `name`), INDEX `OrgDomain_name_status_idx`(`name`, `status`), PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE TABLE `OrgDnsRecord` (
  `id` VARCHAR(191) NOT NULL, `orgId` VARCHAR(191) NOT NULL, `domainId` VARCHAR(191) NOT NULL, `type` VARCHAR(5) NOT NULL, `name` VARCHAR(253) NOT NULL, `value` VARCHAR(2100) NOT NULL,
  `ttl` INTEGER NOT NULL DEFAULT 3600, `priority` INTEGER NULL, `weight` INTEGER NULL, `port` INTEGER NULL, `purpose` VARCHAR(10) NOT NULL DEFAULT 'custom', `status` VARCHAR(10) NOT NULL DEFAULT 'unchecked',
  `lastSeen` VARCHAR(500) NULL, `lastCheckedAt` DATETIME(3) NULL, `createdById` VARCHAR(40) NOT NULL, `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), `updatedAt` DATETIME(3) NOT NULL,
  INDEX `OrgDnsRecord_domainId_idx`(`domainId`), INDEX `OrgDnsRecord_orgId_idx`(`orgId`), PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
ALTER TABLE `OrgDomain` ADD CONSTRAINT `OrgDomain_orgId_fkey` FOREIGN KEY (`orgId`) REFERENCES `Organization`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `OrgDnsRecord` ADD CONSTRAINT `OrgDnsRecord_orgId_fkey` FOREIGN KEY (`orgId`) REFERENCES `Organization`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `OrgDnsRecord` ADD CONSTRAINT `OrgDnsRecord_domainId_fkey` FOREIGN KEY (`domainId`) REFERENCES `OrgDomain`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
