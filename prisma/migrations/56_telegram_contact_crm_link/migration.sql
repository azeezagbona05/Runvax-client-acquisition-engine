-- Telegram contacts can point at the CRM contact they turned out to be. Additive (one nullable column, one index).
-- Rollback: DROP INDEX TelegramContact_crmContactId_idx ON TelegramContact; ALTER TABLE TelegramContact DROP COLUMN crmContactId;
ALTER TABLE `TelegramContact` ADD COLUMN `crmContactId` VARCHAR(40) NULL;
CREATE INDEX `TelegramContact_crmContactId_idx` ON `TelegramContact`(`crmContactId`);
