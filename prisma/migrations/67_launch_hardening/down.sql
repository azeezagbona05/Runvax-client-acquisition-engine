DROP TABLE `JobRun`;
DROP TABLE `RateLimitBucket`;
ALTER TABLE `BusinessSubscription` DROP COLUMN `nextSubscriptionCode`, DROP COLUMN `nextEmailToken`, DROP COLUMN `nextPlanCode`;
ALTER TABLE `User` DROP COLUMN `sessionsValidFrom`;
