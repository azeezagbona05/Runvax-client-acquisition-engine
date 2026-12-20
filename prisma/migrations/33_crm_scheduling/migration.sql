-- CreateTable
CREATE TABLE `CrmSchedulingSettings` (
    `id` VARCHAR(191) NOT NULL,
    `orgId` VARCHAR(191) NOT NULL,
    `timezone` VARCHAR(64) NOT NULL DEFAULT 'Africa/Lagos',
    `minNoticeMinutes` INTEGER NOT NULL DEFAULT 120,
    `maxAdvanceDays` INTEGER NOT NULL DEFAULT 60,
    `slotStepMinutes` INTEGER NOT NULL DEFAULT 30,
    `confirmationPolicy` VARCHAR(8) NOT NULL DEFAULT 'staff',
    `cancelNoticeHours` INTEGER NOT NULL DEFAULT 24,
    `reminderHoursBefore` INTEGER NOT NULL DEFAULT 24,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,
    UNIQUE INDEX `CrmSchedulingSettings_orgId_key`(`orgId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
-- CreateTable
CREATE TABLE `CrmLocation` (
    `id` VARCHAR(191) NOT NULL,
    `orgId` VARCHAR(191) NOT NULL,
    `name` VARCHAR(120) NOT NULL,
    `address` VARCHAR(300) NULL,
    `timezone` VARCHAR(64) NULL,
    `active` BOOLEAN NOT NULL DEFAULT true,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    INDEX `CrmLocation_orgId_active_idx`(`orgId`, `active`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
-- CreateTable
CREATE TABLE `CrmService` (
    `id` VARCHAR(191) NOT NULL,
    `orgId` VARCHAR(191) NOT NULL,
    `name` VARCHAR(120) NOT NULL,
    `description` VARCHAR(400) NULL,
    `durationMin` INTEGER NOT NULL,
    `bufferBeforeMin` INTEGER NOT NULL DEFAULT 0,
    `bufferAfterMin` INTEGER NOT NULL DEFAULT 0,
    `active` BOOLEAN NOT NULL DEFAULT true,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    INDEX `CrmService_orgId_active_idx`(`orgId`, `active`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
-- CreateTable
CREATE TABLE `CrmStaff` (
    `id` VARCHAR(191) NOT NULL,
    `orgId` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(40) NULL,
    `name` VARCHAR(120) NOT NULL,
    `email` VARCHAR(190) NULL,
    `locationId` VARCHAR(40) NULL,
    `active` BOOLEAN NOT NULL DEFAULT true,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    INDEX `CrmStaff_orgId_active_idx`(`orgId`, `active`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
-- CreateTable
CREATE TABLE `CrmStaffService` (
    `staffId` VARCHAR(191) NOT NULL,
    `serviceId` VARCHAR(191) NOT NULL,
    INDEX `CrmStaffService_serviceId_idx`(`serviceId`),
    PRIMARY KEY (`staffId`, `serviceId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
-- CreateTable
CREATE TABLE `CrmAvailabilityRule` (
    `id` VARCHAR(191) NOT NULL,
    `orgId` VARCHAR(191) NOT NULL,
    `staffId` VARCHAR(191) NOT NULL,
    `kind` VARCHAR(6) NOT NULL DEFAULT 'hours',
    `weekday` INTEGER NOT NULL,
    `startMin` INTEGER NOT NULL,
    `endMin` INTEGER NOT NULL,
    INDEX `CrmAvailabilityRule_staffId_weekday_idx`(`staffId`, `weekday`),
    INDEX `CrmAvailabilityRule_orgId_idx`(`orgId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
-- CreateTable
CREATE TABLE `CrmBlockedTime` (
    `id` VARCHAR(191) NOT NULL,
    `orgId` VARCHAR(191) NOT NULL,
    `staffId` VARCHAR(40) NULL,
    `startsAt` DATETIME(3) NOT NULL,
    `endsAt` DATETIME(3) NOT NULL,
    `reason` VARCHAR(200) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    INDEX `CrmBlockedTime_orgId_startsAt_idx`(`orgId`, `startsAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
-- CreateTable
CREATE TABLE `CrmAppointment` (
    `id` VARCHAR(191) NOT NULL,
    `orgId` VARCHAR(191) NOT NULL,
    `contactId` VARCHAR(191) NOT NULL,
    `leadId` VARCHAR(40) NULL,
    `serviceId` VARCHAR(40) NULL,
    `staffId` VARCHAR(40) NULL,
    `locationId` VARCHAR(40) NULL,
    `serviceName` VARCHAR(120) NULL,
    `startsAt` DATETIME(3) NULL,
    `endsAt` DATETIME(3) NULL,
    `blockStart` DATETIME(3) NULL,
    `blockEnd` DATETIME(3) NULL,
    `status` VARCHAR(22) NOT NULL,
    `source` VARCHAR(24) NOT NULL DEFAULT 'manual',
    `chatId` VARCHAR(40) NULL,
    `notes` VARCHAR(1000) NULL,
    `cancelReason` VARCHAR(300) NULL,
    `slotKey` VARCHAR(80) NULL,
    `reminderSentAt` DATETIME(3) NULL,
    `rescheduledCount` INTEGER NOT NULL DEFAULT 0,
    `createdById` VARCHAR(40) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,
    UNIQUE INDEX `CrmAppointment_slotKey_key`(`slotKey`),
    INDEX `CrmAppointment_orgId_startsAt_idx`(`orgId`, `startsAt`),
    INDEX `CrmAppointment_orgId_status_startsAt_idx`(`orgId`, `status`, `startsAt`),
    INDEX `CrmAppointment_contactId_idx`(`contactId`),
    INDEX `CrmAppointment_staffId_startsAt_idx`(`staffId`, `startsAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
-- CreateTable
CREATE TABLE `CrmBookingAttempt` (
    `id` VARCHAR(191) NOT NULL,
    `orgId` VARCHAR(191) NOT NULL,
    `chatId` VARCHAR(40) NULL,
    `contactId` VARCHAR(40) NULL,
    `serviceId` VARCHAR(40) NULL,
    `detail` VARCHAR(300) NULL,
    `status` VARCHAR(10) NOT NULL DEFAULT 'active',
    `expiresAt` DATETIME(3) NOT NULL,
    `appointmentId` VARCHAR(40) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,
    INDEX `CrmBookingAttempt_orgId_status_expiresAt_idx`(`orgId`, `status`, `expiresAt`),
    UNIQUE INDEX `CrmBookingAttempt_orgId_chatId_key`(`orgId`, `chatId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
-- AddForeignKey
ALTER TABLE `CrmSchedulingSettings` ADD CONSTRAINT `CrmSchedulingSettings_orgId_fkey` FOREIGN KEY (`orgId`) REFERENCES `Organization`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
-- AddForeignKey
ALTER TABLE `CrmLocation` ADD CONSTRAINT `CrmLocation_orgId_fkey` FOREIGN KEY (`orgId`) REFERENCES `Organization`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
-- AddForeignKey
ALTER TABLE `CrmService` ADD CONSTRAINT `CrmService_orgId_fkey` FOREIGN KEY (`orgId`) REFERENCES `Organization`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
-- AddForeignKey
ALTER TABLE `CrmStaff` ADD CONSTRAINT `CrmStaff_orgId_fkey` FOREIGN KEY (`orgId`) REFERENCES `Organization`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
-- AddForeignKey
ALTER TABLE `CrmStaffService` ADD CONSTRAINT `CrmStaffService_staffId_fkey` FOREIGN KEY (`staffId`) REFERENCES `CrmStaff`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
-- AddForeignKey
ALTER TABLE `CrmStaffService` ADD CONSTRAINT `CrmStaffService_serviceId_fkey` FOREIGN KEY (`serviceId`) REFERENCES `CrmService`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
-- AddForeignKey
ALTER TABLE `CrmAvailabilityRule` ADD CONSTRAINT `CrmAvailabilityRule_orgId_fkey` FOREIGN KEY (`orgId`) REFERENCES `Organization`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
-- AddForeignKey
ALTER TABLE `CrmAvailabilityRule` ADD CONSTRAINT `CrmAvailabilityRule_staffId_fkey` FOREIGN KEY (`staffId`) REFERENCES `CrmStaff`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
-- AddForeignKey
ALTER TABLE `CrmBlockedTime` ADD CONSTRAINT `CrmBlockedTime_orgId_fkey` FOREIGN KEY (`orgId`) REFERENCES `Organization`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
-- AddForeignKey
ALTER TABLE `CrmAppointment` ADD CONSTRAINT `CrmAppointment_orgId_fkey` FOREIGN KEY (`orgId`) REFERENCES `Organization`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
-- AddForeignKey
ALTER TABLE `CrmBookingAttempt` ADD CONSTRAINT `CrmBookingAttempt_orgId_fkey` FOREIGN KEY (`orgId`) REFERENCES `Organization`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
