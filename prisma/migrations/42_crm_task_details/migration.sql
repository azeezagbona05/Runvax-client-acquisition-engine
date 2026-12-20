-- AlterTable
ALTER TABLE `CrmContactTask` ADD COLUMN `description` TEXT NULL,
    ADD COLUMN `leadId` VARCHAR(40) NULL,
    ADD COLUMN `notes` TEXT NULL,
    ADD COLUMN `priority` VARCHAR(8) NOT NULL DEFAULT 'normal',
    ADD COLUMN `source` VARCHAR(16) NOT NULL DEFAULT 'manual';

