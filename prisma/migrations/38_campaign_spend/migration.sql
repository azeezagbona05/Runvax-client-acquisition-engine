-- AlterTable: advertising spend the business types in itself (RUNVAX cannot see ad accounts). Additive, all nullable.
ALTER TABLE `CampaignStudio` ADD COLUMN `adSpend` DECIMAL(12, 2) NULL,
    ADD COLUMN `adSpendCurrency` VARCHAR(3) NULL,
    ADD COLUMN `adSpendUpdatedAt` DATETIME(3) NULL;
