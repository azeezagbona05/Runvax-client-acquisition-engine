-- MANUAL rollback of 24_payment_safety. Not run by any tool: run it by hand, against the intended database only.
-- WARNING: this deletes every PaymentEvent, SubscriptionHistory and PaymentRefund row. Export them first if any exist.
-- Existing tables are restored to exactly their previous shape (the two Payment columns and User.graceEndsAt are new in 24).
DROP TABLE IF EXISTS `PaymentRefund`;
DROP TABLE IF EXISTS `SubscriptionHistory`;
DROP TABLE IF EXISTS `PaymentEvent`;
DROP INDEX `User_graceEndsAt_idx` ON `User`;
ALTER TABLE `User` DROP COLUMN `graceEndsAt`;
ALTER TABLE `Payment` DROP COLUMN `currency`, DROP COLUMN `provider`;
