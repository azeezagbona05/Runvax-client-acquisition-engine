-- CRM sales: commission rules and the amounts earned.
-- Additive: new tables only. Apply BEFORE deploying the code. No existing table or row is changed.
-- CreateTable
CREATE TABLE `CrmCommissionRule` (
    `id` VARCHAR(191) NOT NULL,
    `orgId` VARCHAR(191) NOT NULL,
    `name` VARCHAR(80) NOT NULL,
    `basis` VARCHAR(9) NOT NULL,
    `value` DECIMAL(18, 3) NOT NULL,
    `earnedOn` VARCHAR(9) NOT NULL DEFAULT 'paid',
    `userId` VARCHAR(40) NULL,
    `productId` VARCHAR(40) NULL,
    `categoryId` VARCHAR(40) NULL,
    `startsAt` DATETIME(3) NULL,
    `endsAt` DATETIME(3) NULL,
    `active` BOOLEAN NOT NULL DEFAULT true,
    `createdById` VARCHAR(40) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `CrmCommissionRule_orgId_active_idx`(`orgId`, `active`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `CrmCommission` (
    `id` VARCHAR(191) NOT NULL,
    `orgId` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(40) NOT NULL,
    `saleId` VARCHAR(40) NOT NULL,
    `paymentId` VARCHAR(40) NULL,
    `ruleId` VARCHAR(191) NULL,
    `key` VARCHAR(160) NOT NULL,
    `amount` DECIMAL(18, 3) NOT NULL,
    `currency` VARCHAR(3) NOT NULL,
    `calc` JSON NOT NULL,
    `status` VARCHAR(8) NOT NULL DEFAULT 'earned',
    `earnedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `approvedById` VARCHAR(40) NULL,
    `approvedAt` DATETIME(3) NULL,
    `paidById` VARCHAR(40) NULL,
    `paidAt` DATETIME(3) NULL,
    `paidNote` VARCHAR(200) NULL,
    `voidReason` VARCHAR(200) NULL,

    INDEX `CrmCommission_orgId_userId_earnedAt_idx`(`orgId`, `userId`, `earnedAt`),
    INDEX `CrmCommission_orgId_status_idx`(`orgId`, `status`),
    INDEX `CrmCommission_saleId_idx`(`saleId`),
    UNIQUE INDEX `CrmCommission_orgId_key_key`(`orgId`, `key`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `CrmCommissionRule` ADD CONSTRAINT `CrmCommissionRule_orgId_fkey` FOREIGN KEY (`orgId`) REFERENCES `Organization`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `CrmCommission` ADD CONSTRAINT `CrmCommission_orgId_fkey` FOREIGN KEY (`orgId`) REFERENCES `Organization`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `CrmCommission` ADD CONSTRAINT `CrmCommission_ruleId_fkey` FOREIGN KEY (`ruleId`) REFERENCES `CrmCommissionRule`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

