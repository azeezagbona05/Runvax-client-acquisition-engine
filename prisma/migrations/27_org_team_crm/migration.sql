-- AlterTable
ALTER TABLE `LeadAssignment` ADD COLUMN `orgId` VARCHAR(191) NULL;

-- AlterTable
ALTER TABLE `CrmTask` ADD COLUMN `orgId` VARCHAR(191) NULL;

-- AlterTable
ALTER TABLE `CrmNote` ADD COLUMN `orgId` VARCHAR(191) NULL;

-- CreateIndex
CREATE INDEX `LeadAssignment_orgId_idx` ON `LeadAssignment`(`orgId`);

-- CreateIndex
CREATE INDEX `CrmTask_orgId_idx` ON `CrmTask`(`orgId`);

-- CreateIndex
CREATE INDEX `CrmNote_orgId_idx` ON `CrmNote`(`orgId`);

