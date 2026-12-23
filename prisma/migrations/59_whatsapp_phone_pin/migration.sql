-- WhatsApp Bot Studio: remember the two-step PIN set when a number is registered for the Cloud API (sealed). Additive only: one nullable column.
-- Rollback: ALTER TABLE `WhatsAppPhoneNumber` DROP COLUMN `sealedPin`;
-- AlterTable
ALTER TABLE `WhatsAppPhoneNumber` ADD COLUMN `sealedPin` TEXT NULL;

