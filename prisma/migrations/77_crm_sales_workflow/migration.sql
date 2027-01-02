-- CRM sales workflow: terms, portal catalogue, customer notices, credit notes, linked invoice corrections.
-- Additive: two new tables, and new columns with defaults on existing ones. Apply BEFORE deploying the code. No existing row is rewritten.
-- AlterTable
ALTER TABLE `CrmSalesSettings` ADD COLUMN `creditPrefix` VARCHAR(12) NOT NULL DEFAULT 'CRN-',
    ADD COLUMN `customerNotices` JSON NULL,
    ADD COLUMN `dueSoonDays` INTEGER NOT NULL DEFAULT 3,
    ADD COLUMN `nextCredit` INTEGER NOT NULL DEFAULT 1,
    ADD COLUMN `portalCatalogue` BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN `terms` TEXT NULL;

-- AlterTable
ALTER TABLE `CrmProduct` ADD COLUMN `inPortal` BOOLEAN NOT NULL DEFAULT true;

-- AlterTable
ALTER TABLE `CrmSale` ADD COLUMN `credited` DECIMAL(18, 3) NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE `CrmInvoice` ADD COLUMN `dueSoonAt` DATETIME(3) NULL,
    ADD COLUMN `replacesId` VARCHAR(40) NULL;

-- CreateTable
CREATE TABLE `CrmCreditNote` (
    `id` VARCHAR(191) NOT NULL,
    `orgId` VARCHAR(191) NOT NULL,
    `saleId` VARCHAR(191) NOT NULL,
    `invoiceId` VARCHAR(40) NOT NULL,
    `number` VARCHAR(30) NOT NULL,
    `status` VARCHAR(9) NOT NULL DEFAULT 'issued',
    `amount` DECIMAL(18, 3) NOT NULL,
    `tax` DECIMAL(18, 3) NOT NULL DEFAULT 0,
    `currency` VARCHAR(3) NOT NULL,
    `reason` VARCHAR(300) NOT NULL,
    `snapshot` JSON NOT NULL,
    `idempotencyKey` VARCHAR(80) NULL,
    `issuedById` VARCHAR(40) NULL,
    `issuedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `cancelledById` VARCHAR(40) NULL,
    `cancelledAt` DATETIME(3) NULL,
    `cancelReason` VARCHAR(300) NULL,
    `sentAt` DATETIME(3) NULL,
    `sentTo` VARCHAR(190) NULL,

    INDEX `CrmCreditNote_orgId_issuedAt_idx`(`orgId`, `issuedAt`),
    INDEX `CrmCreditNote_saleId_idx`(`saleId`),
    INDEX `CrmCreditNote_invoiceId_idx`(`invoiceId`),
    UNIQUE INDEX `CrmCreditNote_orgId_number_key`(`orgId`, `number`),
    UNIQUE INDEX `CrmCreditNote_orgId_idempotencyKey_key`(`orgId`, `idempotencyKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `CrmCustomerNotice` (
    `id` VARCHAR(191) NOT NULL,
    `orgId` VARCHAR(191) NOT NULL,
    `saleId` VARCHAR(40) NOT NULL,
    `contactId` VARCHAR(40) NOT NULL,
    `event` VARCHAR(20) NOT NULL,
    `channel` VARCHAR(8) NOT NULL,
    `refType` VARCHAR(8) NOT NULL,
    `refId` VARCHAR(40) NOT NULL,
    `body` VARCHAR(500) NOT NULL,
    `dedupeKey` VARCHAR(160) NOT NULL,
    `status` VARCHAR(8) NOT NULL DEFAULT 'queued',
    `attempts` INTEGER NOT NULL DEFAULT 0,
    `nextAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `sentAt` DATETIME(3) NULL,
    `sentTo` VARCHAR(190) NULL,
    `reason` VARCHAR(300) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `CrmCustomerNotice_status_nextAt_idx`(`status`, `nextAt`),
    INDEX `CrmCustomerNotice_orgId_saleId_createdAt_idx`(`orgId`, `saleId`, `createdAt`),
    UNIQUE INDEX `CrmCustomerNotice_orgId_dedupeKey_key`(`orgId`, `dedupeKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `CrmCreditNote` ADD CONSTRAINT `CrmCreditNote_orgId_fkey` FOREIGN KEY (`orgId`) REFERENCES `Organization`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `CrmCreditNote` ADD CONSTRAINT `CrmCreditNote_saleId_fkey` FOREIGN KEY (`saleId`) REFERENCES `CrmSale`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `CrmCustomerNotice` ADD CONSTRAINT `CrmCustomerNotice_orgId_fkey` FOREIGN KEY (`orgId`) REFERENCES `Organization`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

