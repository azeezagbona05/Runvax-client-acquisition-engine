-- AlterTable
ALTER TABLE `OutreachCampaign` ADD COLUMN `orgId` VARCHAR(191) NULL;

-- AlterTable
ALTER TABLE `OutreachLead` ADD COLUMN `orgId` VARCHAR(191) NULL;

-- AlterTable
ALTER TABLE `CampaignTemplate` ADD COLUMN `orgId` VARCHAR(191) NULL;

-- AlterTable
ALTER TABLE `CustomAgent` ADD COLUMN `orgId` VARCHAR(191) NULL;

-- CreateIndex
CREATE INDEX `OutreachCampaign_orgId_idx` ON `OutreachCampaign`(`orgId`);

-- CreateIndex
CREATE INDEX `OutreachLead_orgId_idx` ON `OutreachLead`(`orgId`);

-- CreateIndex
CREATE INDEX `CampaignTemplate_orgId_idx` ON `CampaignTemplate`(`orgId`);

-- CreateIndex
CREATE INDEX `CustomAgent_orgId_idx` ON `CustomAgent`(`orgId`);

