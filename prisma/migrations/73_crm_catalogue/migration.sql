-- CRM sales: team roles, products and services, units, files and document settings.
-- Additive: new tables only. Apply BEFORE deploying the code. No existing table or row is changed.
-- CreateTable
CREATE TABLE `CrmSalesSettings` (
    `orgId` VARCHAR(191) NOT NULL,
    `currency` VARCHAR(3) NOT NULL,
    `businessName` VARCHAR(160) NULL,
    `address` VARCHAR(400) NULL,
    `email` VARCHAR(190) NULL,
    `phone` VARCHAR(40) NULL,
    `website` VARCHAR(255) NULL,
    `taxId` VARCHAR(60) NULL,
    `taxLabel` VARCHAR(20) NOT NULL DEFAULT 'Tax',
    `defaultTaxRate` DECIMAL(6, 3) NULL,
    `logoFileId` VARCHAR(40) NULL,
    `salePrefix` VARCHAR(12) NOT NULL DEFAULT 'SAL-',
    `invoicePrefix` VARCHAR(12) NOT NULL DEFAULT 'INV-',
    `receiptPrefix` VARCHAR(12) NOT NULL DEFAULT 'RCP-',
    `paymentPrefix` VARCHAR(12) NOT NULL DEFAULT 'PAY-',
    `nextSale` INTEGER NOT NULL DEFAULT 1,
    `nextInvoice` INTEGER NOT NULL DEFAULT 1,
    `nextReceipt` INTEGER NOT NULL DEFAULT 1,
    `nextPayment` INTEGER NOT NULL DEFAULT 1,
    `numberPadding` INTEGER NOT NULL DEFAULT 5,
    `dueDays` INTEGER NOT NULL DEFAULT 14,
    `footer` VARCHAR(500) NULL,
    `paymentInstructions` VARCHAR(1000) NULL,
    `paymentMethods` JSON NULL,
    `autoReceipt` BOOLEAN NOT NULL DEFAULT true,
    `aiCatalogue` BOOLEAN NOT NULL DEFAULT false,
    `strictAssignment` BOOLEAN NOT NULL DEFAULT false,
    `updatedById` VARCHAR(40) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    PRIMARY KEY (`orgId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `CrmRole` (
    `id` VARCHAR(191) NOT NULL,
    `orgId` VARCHAR(191) NOT NULL,
    `name` VARCHAR(60) NOT NULL,
    `base` VARCHAR(6) NOT NULL DEFAULT 'agent',
    `scope` VARCHAR(4) NOT NULL DEFAULT 'own',
    `permissions` JSON NOT NULL,
    `createdById` VARCHAR(40) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `CrmRole_orgId_name_key`(`orgId`, `name`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `CrmTeamProfile` (
    `id` VARCHAR(191) NOT NULL,
    `orgId` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(40) NOT NULL,
    `roleKey` VARCHAR(40) NULL,
    `reportsToId` VARCHAR(40) NULL,
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `CrmTeamProfile_orgId_reportsToId_idx`(`orgId`, `reportsToId`),
    UNIQUE INDEX `CrmTeamProfile_orgId_userId_key`(`orgId`, `userId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `CrmTeamInvite` (
    `invitationId` VARCHAR(40) NOT NULL,
    `orgId` VARCHAR(191) NOT NULL,
    `roleKey` VARCHAR(40) NULL,
    `reportsToId` VARCHAR(40) NULL,
    `sentAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `CrmTeamInvite_orgId_idx`(`orgId`),
    PRIMARY KEY (`invitationId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `CrmUnit` (
    `id` VARCHAR(191) NOT NULL,
    `orgId` VARCHAR(191) NOT NULL,
    `name` VARCHAR(40) NOT NULL,
    `decimals` INTEGER NOT NULL DEFAULT 0,
    `standard` BOOLEAN NOT NULL DEFAULT false,
    `active` BOOLEAN NOT NULL DEFAULT true,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `CrmUnit_orgId_name_key`(`orgId`, `name`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `CrmProductCategory` (
    `id` VARCHAR(191) NOT NULL,
    `orgId` VARCHAR(191) NOT NULL,
    `name` VARCHAR(80) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `CrmProductCategory_orgId_name_key`(`orgId`, `name`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `CrmProduct` (
    `id` VARCHAR(191) NOT NULL,
    `orgId` VARCHAR(191) NOT NULL,
    `name` VARCHAR(200) NOT NULL,
    `description` TEXT NULL,
    `sku` VARCHAR(64) NULL,
    `kind` VARCHAR(8) NOT NULL DEFAULT 'product',
    `categoryId` VARCHAR(191) NULL,
    `unitId` VARCHAR(191) NOT NULL,
    `price` DECIMAL(18, 4) NOT NULL,
    `cost` DECIMAL(18, 4) NULL,
    `taxRate` DECIMAL(6, 3) NULL,
    `taxInclusive` BOOLEAN NOT NULL DEFAULT false,
    `imageFileId` VARCHAR(40) NULL,
    `active` BOOLEAN NOT NULL DEFAULT true,
    `createdById` VARCHAR(40) NULL,
    `updatedById` VARCHAR(40) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `CrmProduct_orgId_active_name_idx`(`orgId`, `active`, `name`),
    INDEX `CrmProduct_orgId_categoryId_idx`(`orgId`, `categoryId`),
    UNIQUE INDEX `CrmProduct_orgId_sku_key`(`orgId`, `sku`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `CrmFile` (
    `id` VARCHAR(191) NOT NULL,
    `orgId` VARCHAR(191) NOT NULL,
    `kind` VARCHAR(10) NOT NULL,
    `contactId` VARCHAR(40) NULL,
    `saleId` VARCHAR(40) NULL,
    `paymentId` VARCHAR(40) NULL,
    `name` VARCHAR(200) NOT NULL,
    `mime` VARCHAR(100) NOT NULL,
    `size` INTEGER NOT NULL,
    `shared` BOOLEAN NOT NULL DEFAULT false,
    `downloadable` BOOLEAN NOT NULL DEFAULT true,
    `uploadedById` VARCHAR(40) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `deletedAt` DATETIME(3) NULL,

    INDEX `CrmFile_orgId_contactId_deletedAt_idx`(`orgId`, `contactId`, `deletedAt`),
    INDEX `CrmFile_orgId_saleId_idx`(`orgId`, `saleId`),
    INDEX `CrmFile_orgId_paymentId_idx`(`orgId`, `paymentId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `CrmFileBlob` (
    `fileId` VARCHAR(191) NOT NULL,
    `data` LONGBLOB NOT NULL,

    PRIMARY KEY (`fileId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `CrmSalesSettings` ADD CONSTRAINT `CrmSalesSettings_orgId_fkey` FOREIGN KEY (`orgId`) REFERENCES `Organization`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `CrmRole` ADD CONSTRAINT `CrmRole_orgId_fkey` FOREIGN KEY (`orgId`) REFERENCES `Organization`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `CrmTeamProfile` ADD CONSTRAINT `CrmTeamProfile_orgId_fkey` FOREIGN KEY (`orgId`) REFERENCES `Organization`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `CrmTeamInvite` ADD CONSTRAINT `CrmTeamInvite_orgId_fkey` FOREIGN KEY (`orgId`) REFERENCES `Organization`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `CrmUnit` ADD CONSTRAINT `CrmUnit_orgId_fkey` FOREIGN KEY (`orgId`) REFERENCES `Organization`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `CrmProductCategory` ADD CONSTRAINT `CrmProductCategory_orgId_fkey` FOREIGN KEY (`orgId`) REFERENCES `Organization`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `CrmProduct` ADD CONSTRAINT `CrmProduct_orgId_fkey` FOREIGN KEY (`orgId`) REFERENCES `Organization`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `CrmProduct` ADD CONSTRAINT `CrmProduct_categoryId_fkey` FOREIGN KEY (`categoryId`) REFERENCES `CrmProductCategory`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `CrmProduct` ADD CONSTRAINT `CrmProduct_unitId_fkey` FOREIGN KEY (`unitId`) REFERENCES `CrmUnit`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `CrmFile` ADD CONSTRAINT `CrmFile_orgId_fkey` FOREIGN KEY (`orgId`) REFERENCES `Organization`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `CrmFileBlob` ADD CONSTRAINT `CrmFileBlob_fileId_fkey` FOREIGN KEY (`fileId`) REFERENCES `CrmFile`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

