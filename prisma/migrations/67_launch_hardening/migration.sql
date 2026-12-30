-- Launch hardening: session revocation, pending auto-renewal on a plan change, shared request limits, job heartbeat.
-- Additive only. Apply BEFORE deploying the code (after 66_org_account_records).
ALTER TABLE `User` ADD COLUMN `sessionsValidFrom` DATETIME(3) NULL;
ALTER TABLE `BusinessSubscription`
  ADD COLUMN `nextSubscriptionCode` VARCHAR(64) NULL,
  ADD COLUMN `nextEmailToken` VARCHAR(64) NULL,
  ADD COLUMN `nextPlanCode` VARCHAR(64) NULL;
CREATE TABLE `RateLimitBucket` (
  `key` VARCHAR(191) NOT NULL,
  `count` INTEGER NOT NULL DEFAULT 0,
  `resetAt` DATETIME(3) NOT NULL,
  INDEX `RateLimitBucket_resetAt_idx`(`resetAt`),
  PRIMARY KEY (`key`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE TABLE `JobRun` (
  `name` VARCHAR(80) NOT NULL,
  `lastRunAt` DATETIME(3) NOT NULL,
  PRIMARY KEY (`name`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
