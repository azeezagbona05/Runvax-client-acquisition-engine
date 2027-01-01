-- CRM sales: sales, their lines, payments, invoices and receipts. Needs 73.
-- Additive: new tables only. Apply BEFORE deploying the code. No existing table or row is changed.
-- CreateTable
CREATE TABLE `CrmSale` (
    `id` VARCHAR(191) NOT NULL,
    `orgId` VARCHAR(191) NOT NULL,
    `number` VARCHAR(30) NOT NULL,
    `contactId` VARCHAR(40) NULL,
    `customerName` VARCHAR(200) NOT NULL,
    `customerEmail` VARCHAR(190) NULL,
    `customerPhone` VARCHAR(40) NULL,
    `customerAddress` VARCHAR(400) NULL,
    `companyId` VARCHAR(40) NULL,
    `companyName` VARCHAR(200) NULL,
    `opportunityId` VARCHAR(40) NULL,
    `leadId` VARCHAR(40) NULL,
    `salespersonId` VARCHAR(40) NULL,
    `saleDate` DATETIME(3) NOT NULL,
    `status` VARCHAR(10) NOT NULL DEFAULT 'draft',
    `paymentStatus` VARCHAR(14) NOT NULL DEFAULT 'unpaid',
    `currency` VARCHAR(3) NOT NULL,
    `subtotal` DECIMAL(18, 3) NOT NULL DEFAULT 0,
    `discountTotal` DECIMAL(18, 3) NOT NULL DEFAULT 0,
    `taxTotal` DECIMAL(18, 3) NOT NULL DEFAULT 0,
    `taxIncluded` DECIMAL(18, 3) NOT NULL DEFAULT 0,
    `total` DECIMAL(18, 3) NOT NULL DEFAULT 0,
    `paid` DECIMAL(18, 3) NOT NULL DEFAULT 0,
    `refunded` DECIMAL(18, 3) NOT NULL DEFAULT 0,
    `outstanding` DECIMAL(18, 3) NOT NULL DEFAULT 0,
    `notes` TEXT NULL,
    `customerNote` VARCHAR(1000) NULL,
    `commissionPlan` JSON NULL,
    `idempotencyKey` VARCHAR(80) NULL,
    `createdById` VARCHAR(40) NULL,
    `updatedById` VARCHAR(40) NULL,
    `confirmedById` VARCHAR(40) NULL,
    `confirmedAt` DATETIME(3) NULL,
    `cancelledById` VARCHAR(40) NULL,
    `cancelledAt` DATETIME(3) NULL,
    `cancelReason` VARCHAR(300) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `CrmSale_orgId_saleDate_idx`(`orgId`, `saleDate`),
    INDEX `CrmSale_orgId_status_paymentStatus_idx`(`orgId`, `status`, `paymentStatus`),
    INDEX `CrmSale_orgId_salespersonId_saleDate_idx`(`orgId`, `salespersonId`, `saleDate`),
    INDEX `CrmSale_orgId_contactId_idx`(`orgId`, `contactId`),
    INDEX `CrmSale_opportunityId_idx`(`opportunityId`),
    UNIQUE INDEX `CrmSale_orgId_number_key`(`orgId`, `number`),
    UNIQUE INDEX `CrmSale_orgId_idempotencyKey_key`(`orgId`, `idempotencyKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `CrmSaleItem` (
    `id` VARCHAR(191) NOT NULL,
    `orgId` VARCHAR(191) NOT NULL,
    `saleId` VARCHAR(191) NOT NULL,
    `position` INTEGER NOT NULL DEFAULT 0,
    `productId` VARCHAR(40) NULL,
    `name` VARCHAR(200) NOT NULL,
    `description` VARCHAR(1000) NULL,
    `sku` VARCHAR(64) NULL,
    `kind` VARCHAR(8) NOT NULL DEFAULT 'product',
    `categoryId` VARCHAR(40) NULL,
    `categoryName` VARCHAR(80) NULL,
    `unitName` VARCHAR(40) NOT NULL,
    `unitDecimals` INTEGER NOT NULL DEFAULT 0,
    `quantity` DECIMAL(18, 4) NOT NULL,
    `unitPrice` DECIMAL(18, 4) NOT NULL,
    `unitCost` DECIMAL(18, 4) NULL,
    `discountType` VARCHAR(7) NULL,
    `discountValue` DECIMAL(18, 3) NULL,
    `taxRate` DECIMAL(6, 3) NOT NULL DEFAULT 0,
    `taxInclusive` BOOLEAN NOT NULL DEFAULT false,
    `gross` DECIMAL(18, 3) NOT NULL,
    `discount` DECIMAL(18, 3) NOT NULL DEFAULT 0,
    `tax` DECIMAL(18, 3) NOT NULL DEFAULT 0,
    `total` DECIMAL(18, 3) NOT NULL,

    INDEX `CrmSaleItem_saleId_position_idx`(`saleId`, `position`),
    INDEX `CrmSaleItem_orgId_productId_idx`(`orgId`, `productId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `CrmPayment` (
    `id` VARCHAR(191) NOT NULL,
    `orgId` VARCHAR(191) NOT NULL,
    `saleId` VARCHAR(191) NOT NULL,
    `number` VARCHAR(30) NOT NULL,
    `kind` VARCHAR(8) NOT NULL DEFAULT 'payment',
    `ofPaymentId` VARCHAR(40) NULL,
    `status` VARCHAR(9) NOT NULL DEFAULT 'recorded',
    `amount` DECIMAL(18, 3) NOT NULL,
    `currency` VARCHAR(3) NOT NULL,
    `method` VARCHAR(24) NOT NULL,
    `methodLabel` VARCHAR(40) NOT NULL,
    `paidAt` DATETIME(3) NOT NULL,
    `reference` VARCHAR(120) NULL,
    `externalKey` VARCHAR(160) NULL,
    `idempotencyKey` VARCHAR(80) NULL,
    `notes` VARCHAR(1000) NULL,
    `recordedById` VARCHAR(40) NULL,
    `confirmedById` VARCHAR(40) NULL,
    `confirmedAt` DATETIME(3) NULL,
    `rejectedById` VARCHAR(40) NULL,
    `rejectedAt` DATETIME(3) NULL,
    `rejectReason` VARCHAR(300) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `CrmPayment_orgId_status_confirmedAt_idx`(`orgId`, `status`, `confirmedAt`),
    INDEX `CrmPayment_saleId_idx`(`saleId`),
    INDEX `CrmPayment_ofPaymentId_idx`(`ofPaymentId`),
    UNIQUE INDEX `CrmPayment_orgId_number_key`(`orgId`, `number`),
    UNIQUE INDEX `CrmPayment_orgId_idempotencyKey_key`(`orgId`, `idempotencyKey`),
    UNIQUE INDEX `CrmPayment_orgId_externalKey_key`(`orgId`, `externalKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `CrmInvoice` (
    `id` VARCHAR(191) NOT NULL,
    `orgId` VARCHAR(191) NOT NULL,
    `saleId` VARCHAR(191) NOT NULL,
    `activeKey` VARCHAR(40) NULL,
    `number` VARCHAR(30) NULL,
    `status` VARCHAR(9) NOT NULL DEFAULT 'draft',
    `issuedAt` DATETIME(3) NULL,
    `dueAt` DATETIME(3) NULL,
    `total` DECIMAL(18, 3) NOT NULL DEFAULT 0,
    `currency` VARCHAR(3) NOT NULL,
    `snapshot` JSON NULL,
    `sentAt` DATETIME(3) NULL,
    `sentTo` VARCHAR(190) NULL,
    `remindedAt` DATETIME(3) NULL,
    `reminders` INTEGER NOT NULL DEFAULT 0,
    `overdueAt` DATETIME(3) NULL,
    `createdById` VARCHAR(40) NULL,
    `issuedById` VARCHAR(40) NULL,
    `cancelledById` VARCHAR(40) NULL,
    `cancelledAt` DATETIME(3) NULL,
    `cancelReason` VARCHAR(300) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `CrmInvoice_activeKey_key`(`activeKey`),
    INDEX `CrmInvoice_orgId_status_dueAt_idx`(`orgId`, `status`, `dueAt`),
    INDEX `CrmInvoice_saleId_idx`(`saleId`),
    UNIQUE INDEX `CrmInvoice_orgId_number_key`(`orgId`, `number`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `CrmReceipt` (
    `id` VARCHAR(191) NOT NULL,
    `orgId` VARCHAR(191) NOT NULL,
    `saleId` VARCHAR(191) NOT NULL,
    `paymentId` VARCHAR(191) NOT NULL,
    `number` VARCHAR(30) NOT NULL,
    `kind` VARCHAR(8) NOT NULL DEFAULT 'receipt',
    `amount` DECIMAL(18, 3) NOT NULL,
    `currency` VARCHAR(3) NOT NULL,
    `snapshot` JSON NOT NULL,
    `issuedById` VARCHAR(40) NULL,
    `issuedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `sentAt` DATETIME(3) NULL,
    `sentTo` VARCHAR(190) NULL,

    UNIQUE INDEX `CrmReceipt_paymentId_key`(`paymentId`),
    INDEX `CrmReceipt_orgId_issuedAt_idx`(`orgId`, `issuedAt`),
    INDEX `CrmReceipt_saleId_idx`(`saleId`),
    UNIQUE INDEX `CrmReceipt_orgId_number_key`(`orgId`, `number`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `CrmSale` ADD CONSTRAINT `CrmSale_orgId_fkey` FOREIGN KEY (`orgId`) REFERENCES `Organization`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `CrmSaleItem` ADD CONSTRAINT `CrmSaleItem_saleId_fkey` FOREIGN KEY (`saleId`) REFERENCES `CrmSale`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `CrmPayment` ADD CONSTRAINT `CrmPayment_orgId_fkey` FOREIGN KEY (`orgId`) REFERENCES `Organization`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `CrmPayment` ADD CONSTRAINT `CrmPayment_saleId_fkey` FOREIGN KEY (`saleId`) REFERENCES `CrmSale`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `CrmInvoice` ADD CONSTRAINT `CrmInvoice_orgId_fkey` FOREIGN KEY (`orgId`) REFERENCES `Organization`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `CrmInvoice` ADD CONSTRAINT `CrmInvoice_saleId_fkey` FOREIGN KEY (`saleId`) REFERENCES `CrmSale`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `CrmReceipt` ADD CONSTRAINT `CrmReceipt_orgId_fkey` FOREIGN KEY (`orgId`) REFERENCES `Organization`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `CrmReceipt` ADD CONSTRAINT `CrmReceipt_saleId_fkey` FOREIGN KEY (`saleId`) REFERENCES `CrmSale`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `CrmReceipt` ADD CONSTRAINT `CrmReceipt_paymentId_fkey` FOREIGN KEY (`paymentId`) REFERENCES `CrmPayment`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

