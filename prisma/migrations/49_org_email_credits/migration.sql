-- Email-reveal credits become an organization pool (shared by members, each charge still records who). Additive only.
-- Rollback: drop the unique and index on EmailCreditLedger(orgId), drop column orgId, DROP TABLE OrgEmailWallet.
ALTER TABLE `EmailCreditLedger` ADD COLUMN `orgId` VARCHAR(191) NULL;
CREATE UNIQUE INDEX `EmailCreditLedger_orgId_revealKey_key` ON `EmailCreditLedger`(`orgId`, `revealKey`);
CREATE INDEX `EmailCreditLedger_orgId_kind_source_period_idx` ON `EmailCreditLedger`(`orgId`, `kind`, `source`, `period`);
CREATE TABLE `OrgEmailWallet` (
  `orgId` VARCHAR(191) NOT NULL, `balance` INTEGER NOT NULL DEFAULT 0, `updatedAt` DATETIME(3) NOT NULL, PRIMARY KEY (`orgId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
-- Existing history and balances move to each user's personal organization, so nothing is charged twice or lost.
UPDATE `EmailCreditLedger` l JOIN `Organization` o ON o.`legacyOwnerUserId` = l.`userId` SET l.`orgId` = o.`id` WHERE l.`orgId` IS NULL;
INSERT INTO `OrgEmailWallet` (`orgId`, `balance`, `updatedAt`) SELECT o.`id`, w.`balance`, CURRENT_TIMESTAMP(3) FROM `EmailWallet` w JOIN `Organization` o ON o.`legacyOwnerUserId` = w.`userId` WHERE w.`balance` > 0;
