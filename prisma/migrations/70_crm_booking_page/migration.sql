-- CRM: public booking page, and a choice per channel about automatic messages.
-- Additive. Apply BEFORE deploying the code (after 69_crm_growth).
ALTER TABLE `CrmSchedulingSettings`
  ADD COLUMN `bookingOn` BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN `bookingSlug` VARCHAR(60) NULL,
  ADD COLUMN `bookingIntro` VARCHAR(400) NULL;
CREATE UNIQUE INDEX `CrmSchedulingSettings_bookingSlug_key` ON `CrmSchedulingSettings`(`bookingSlug`);
ALTER TABLE `CrmService` ADD COLUMN `online` BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE `CrmContact`
  ADD COLUMN `whatsappOptOutAt` DATETIME(3) NULL,
  ADD COLUMN `telegramOptOutAt` DATETIME(3) NULL;
-- Until now an email unsubscribe also stopped automatic chat messages. Keep it that way for everyone who has already unsubscribed.
UPDATE `CrmContact` SET `whatsappOptOutAt` = `emailOptOutAt`, `telegramOptOutAt` = `emailOptOutAt` WHERE `emailOptOutAt` IS NOT NULL;
