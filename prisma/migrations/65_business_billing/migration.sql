-- Business Account billing. Additive: five new tables and two new Organization columns.
-- Rollback: DROP TABLE `BillingEvent`,`BillingInvoice`,`BusinessSubscription`,`BusinessAccountMember`,`BillingPlan`,`BusinessAccount`;
--           ALTER TABLE `Organization` DROP COLUMN `businessAccountId`, DROP COLUMN `planRestricted`;
-- AlterTable
ALTER TABLE `Organization` ADD COLUMN `businessAccountId` VARCHAR(40) NULL,
    ADD COLUMN `planRestricted` BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE `BusinessAccount` (
    `id` VARCHAR(191) NOT NULL,
    `name` VARCHAR(160) NOT NULL,
    `ownerUserId` VARCHAR(40) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `BusinessAccount_ownerUserId_key`(`ownerUserId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `BusinessAccountMember` (
    `id` VARCHAR(191) NOT NULL,
    `accountId` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(40) NOT NULL,
    `role` VARCHAR(16) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `BusinessAccountMember_userId_idx`(`userId`),
    UNIQUE INDEX `BusinessAccountMember_accountId_userId_key`(`accountId`, `userId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `BillingPlan` (
    `id` VARCHAR(191) NOT NULL,
    `code` VARCHAR(32) NOT NULL,
    `name` VARCHAR(80) NOT NULL,
    `description` VARCHAR(300) NULL,
    `priceMonthlyKobo` INTEGER NULL,
    `priceAnnualKobo` INTEGER NULL,
    `annualDiscountPct` INTEGER NULL,
    `maxOrganizations` INTEGER NOT NULL,
    `maxTeamSeats` INTEGER NULL,
    `maxAgents` INTEGER NULL,
    `maxWebsites` INTEGER NULL,
    `appPlan` VARCHAR(16) NOT NULL DEFAULT 'pro',
    `isActive` BOOLEAN NOT NULL DEFAULT true,
    `isPublic` BOOLEAN NOT NULL DEFAULT true,
    `isRecommended` BOOLEAN NOT NULL DEFAULT false,
    `isEnterprise` BOOLEAN NOT NULL DEFAULT false,
    `paystackPlanMonthly` VARCHAR(64) NULL,
    `paystackPlanAnnual` VARCHAR(64) NULL,
    `sortOrder` INTEGER NOT NULL DEFAULT 0,
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `BillingPlan_code_key`(`code`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `BusinessSubscription` (
    `id` VARCHAR(191) NOT NULL,
    `accountId` VARCHAR(191) NOT NULL,
    `planId` VARCHAR(191) NOT NULL,
    `interval` VARCHAR(8) NOT NULL DEFAULT 'month',
    `priceKobo` INTEGER NOT NULL DEFAULT 0,
    `limits` JSON NOT NULL,
    `currentPeriodEnd` DATETIME(3) NULL,
    `graceEndsAt` DATETIME(3) NULL,
    `cancelAtPeriodEnd` BOOLEAN NOT NULL DEFAULT false,
    `suspendedAt` DATETIME(3) NULL,
    `pendingPlanId` VARCHAR(40) NULL,
    `pendingKeepOrgIds` JSON NULL,
    `paystackCustomerCode` VARCHAR(64) NULL,
    `paystackSubscriptionCode` VARCHAR(64) NULL,
    `paystackEmailToken` VARCHAR(64) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `BusinessSubscription_accountId_key`(`accountId`),
    INDEX `BusinessSubscription_paystackSubscriptionCode_idx`(`paystackSubscriptionCode`),
    INDEX `BusinessSubscription_paystackCustomerCode_idx`(`paystackCustomerCode`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `BillingInvoice` (
    `id` VARCHAR(191) NOT NULL,
    `number` VARCHAR(40) NOT NULL,
    `accountId` VARCHAR(191) NOT NULL,
    `planId` VARCHAR(40) NOT NULL,
    `planName` VARCHAR(80) NOT NULL,
    `interval` VARCHAR(8) NOT NULL,
    `amountKobo` INTEGER NOT NULL,
    `currency` VARCHAR(3) NOT NULL DEFAULT 'NGN',
    `status` VARCHAR(10) NOT NULL DEFAULT 'pending',
    `reference` VARCHAR(191) NOT NULL,
    `failureReason` VARCHAR(200) NULL,
    `ngnPerUsd` DOUBLE NULL,
    `periodStart` DATETIME(3) NULL,
    `periodEnd` DATETIME(3) NULL,
    `paidAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `BillingInvoice_number_key`(`number`),
    UNIQUE INDEX `BillingInvoice_reference_key`(`reference`),
    INDEX `BillingInvoice_accountId_createdAt_idx`(`accountId`, `createdAt`),
    INDEX `BillingInvoice_status_createdAt_idx`(`status`, `createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `BillingEvent` (
    `id` VARCHAR(191) NOT NULL,
    `accountId` VARCHAR(191) NOT NULL,
    `action` VARCHAR(40) NOT NULL,
    `actorType` VARCHAR(8) NOT NULL,
    `actorId` VARCHAR(191) NULL,
    `reason` VARCHAR(500) NULL,
    `data` JSON NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `BillingEvent_accountId_createdAt_idx`(`accountId`, `createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateIndex
CREATE INDEX `Organization_businessAccountId_idx` ON `Organization`(`businessAccountId`);

-- AddForeignKey
ALTER TABLE `BusinessAccountMember` ADD CONSTRAINT `BusinessAccountMember_accountId_fkey` FOREIGN KEY (`accountId`) REFERENCES `BusinessAccount`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `BusinessSubscription` ADD CONSTRAINT `BusinessSubscription_accountId_fkey` FOREIGN KEY (`accountId`) REFERENCES `BusinessAccount`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `BusinessSubscription` ADD CONSTRAINT `BusinessSubscription_planId_fkey` FOREIGN KEY (`planId`) REFERENCES `BillingPlan`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `BillingInvoice` ADD CONSTRAINT `BillingInvoice_accountId_fkey` FOREIGN KEY (`accountId`) REFERENCES `BusinessAccount`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `BillingEvent` ADD CONSTRAINT `BillingEvent_accountId_fkey` FOREIGN KEY (`accountId`) REFERENCES `BusinessAccount`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;


-- Launch plans (prices in kobo; editable in Super Admin). A year costs ten months (approved 2026-12-27).
INSERT INTO `BillingPlan` (`id`,`code`,`name`,`description`,`priceMonthlyKobo`,`priceAnnualKobo`,`maxOrganizations`,`appPlan`,`isRecommended`,`isEnterprise`,`sortOrder`,`updatedAt`) VALUES
('bp_starter','starter','Starter','One business workspace.',2900000,29000000,1,'pro',false,false,1,NOW(3)),
('bp_growth','growth','Growth','Two business workspaces.',7900000,79000000,2,'pro',true,false,2,NOW(3)),
('bp_business','business','Business','Five business workspaces.',19900000,199000000,5,'agency',false,false,3,NOW(3)),
('bp_enterprise','enterprise','Enterprise','Custom limits, arranged with our team.',NULL,NULL,10,'agency',false,true,4,NOW(3));
