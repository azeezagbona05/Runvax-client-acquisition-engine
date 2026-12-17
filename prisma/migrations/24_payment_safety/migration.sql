-- AlterTable
ALTER TABLE `User` ADD COLUMN `graceEndsAt` DATETIME(3) NULL;

-- AlterTable
ALTER TABLE `Payment` ADD COLUMN `currency` VARCHAR(3) NULL,
    ADD COLUMN `provider` VARCHAR(16) NULL;

-- CreateTable
CREATE TABLE `PaymentEvent` (
    `id` VARCHAR(191) NOT NULL,
    `provider` VARCHAR(16) NOT NULL,
    `eventKey` VARCHAR(190) NOT NULL,
    `eventType` VARCHAR(48) NOT NULL,
    `reference` VARCHAR(191) NULL,
    `userId` VARCHAR(191) NULL,
    `orgId` VARCHAR(191) NULL,
    `payload` JSON NOT NULL,
    `source` VARCHAR(10) NOT NULL DEFAULT 'webhook',
    `status` VARCHAR(12) NOT NULL DEFAULT 'received',
    `attempts` INTEGER NOT NULL DEFAULT 0,
    `lockedUntil` DATETIME(3) NULL,
    `note` VARCHAR(300) NULL,
    `receivedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `processedAt` DATETIME(3) NULL,

    INDEX `PaymentEvent_status_receivedAt_idx`(`status`, `receivedAt`),
    INDEX `PaymentEvent_reference_idx`(`reference`),
    UNIQUE INDEX `PaymentEvent_provider_eventKey_key`(`provider`, `eventKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `SubscriptionHistory` (
    `id` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `orgId` VARCHAR(191) NULL,
    `kind` VARCHAR(32) NOT NULL,
    `fromPlan` VARCHAR(32) NULL,
    `toPlan` VARCHAR(32) NULL,
    `periodEnd` DATETIME(3) NULL,
    `graceEndsAt` DATETIME(3) NULL,
    `paymentRef` VARCHAR(191) NULL,
    `eventId` VARCHAR(191) NULL,
    `actorType` VARCHAR(8) NOT NULL,
    `actorId` VARCHAR(191) NULL,
    `data` JSON NULL,
    `dedupeKey` VARCHAR(190) NOT NULL,
    `occurredAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `SubscriptionHistory_dedupeKey_key`(`dedupeKey`),
    INDEX `SubscriptionHistory_userId_occurredAt_idx`(`userId`, `occurredAt`),
    INDEX `SubscriptionHistory_orgId_occurredAt_idx`(`orgId`, `occurredAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `PaymentRefund` (
    `id` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NULL,
    `orgId` VARCHAR(191) NULL,
    `paymentId` VARCHAR(191) NULL,
    `reference` VARCHAR(191) NULL,
    `providerRefundId` VARCHAR(120) NOT NULL,
    `amount` INTEGER NULL,
    `currency` VARCHAR(3) NULL,
    `providerStatus` VARCHAR(20) NOT NULL,
    `reviewStatus` VARCHAR(14) NOT NULL DEFAULT 'pending_review',
    `decision` VARCHAR(14) NULL,
    `decisionNote` VARCHAR(500) NULL,
    `decidedBy` VARCHAR(191) NULL,
    `decidedAt` DATETIME(3) NULL,
    `accessChangedAt` DATETIME(3) NULL,
    `eventId` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `PaymentRefund_providerRefundId_key`(`providerRefundId`),
    INDEX `PaymentRefund_reviewStatus_createdAt_idx`(`reviewStatus`, `createdAt`),
    INDEX `PaymentRefund_userId_idx`(`userId`),
    INDEX `PaymentRefund_reference_idx`(`reference`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateIndex
CREATE INDEX `User_graceEndsAt_idx` ON `User`(`graceEndsAt`);

-- AddForeignKey
ALTER TABLE `SubscriptionHistory` ADD CONSTRAINT `SubscriptionHistory_eventId_fkey` FOREIGN KEY (`eventId`) REFERENCES `PaymentEvent`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `PaymentRefund` ADD CONSTRAINT `PaymentRefund_paymentId_fkey` FOREIGN KEY (`paymentId`) REFERENCES `Payment`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `PaymentRefund` ADD CONSTRAINT `PaymentRefund_eventId_fkey` FOREIGN KEY (`eventId`) REFERENCES `PaymentEvent`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

