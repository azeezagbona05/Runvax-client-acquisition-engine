-- CRM: campaign notes and tasks kept with the customer, and permanent erase.
-- Additive. Apply BEFORE deploying the code. No existing row is changed.
-- (71 belongs to the MCP connections work and does not need to be applied first.)
ALTER TABLE `CrmNote` ADD COLUMN `movedAt` DATETIME(3) NULL;
ALTER TABLE `CrmTask` ADD COLUMN `movedAt` DATETIME(3) NULL;
CREATE TABLE `CrmDoNotContact` (
  `id` VARCHAR(191) NOT NULL,
  `orgId` VARCHAR(191) NOT NULL,
  `kind` VARCHAR(5) NOT NULL,
  `hash` CHAR(64) NOT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE INDEX `CrmDoNotContact_orgId_kind_hash_key`(`orgId`, `kind`, `hash`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
ALTER TABLE `CrmDoNotContact` ADD CONSTRAINT `CrmDoNotContact_orgId_fkey` FOREIGN KEY (`orgId`) REFERENCES `Organization`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
