-- WhatsApp Bot Studio: details of a media message (kind, type, name, Meta's media id). The file is not stored; it is fetched from Meta on demand. Additive only: one nullable column.
-- Rollback: ALTER TABLE `WhatsAppMessage` DROP COLUMN `media`;
-- AlterTable
ALTER TABLE `WhatsAppMessage` ADD COLUMN `media` JSON NULL;

