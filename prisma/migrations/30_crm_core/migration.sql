-- CreateTable
CREATE TABLE `CrmProfile` (
    `id` VARCHAR(191) NOT NULL,
    `orgId` VARCHAR(191) NOT NULL,
    `businessType` VARCHAR(24) NOT NULL DEFAULT 'general',
    `capabilities` JSON NULL,
    `terminology` JSON NULL,
    `metricGroups` JSON NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `CrmProfile_orgId_key`(`orgId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `CrmCompany` (
    `id` VARCHAR(191) NOT NULL,
    `orgId` VARCHAR(191) NOT NULL,
    `name` VARCHAR(200) NOT NULL,
    `nameNorm` VARCHAR(200) NOT NULL,
    `domain` VARCHAR(190) NULL,
    `website` VARCHAR(300) NULL,
    `industry` VARCHAR(120) NULL,
    `email` VARCHAR(190) NULL,
    `phone` VARCHAR(40) NULL,
    `address` VARCHAR(400) NULL,
    `notes` TEXT NULL,
    `custom` JSON NULL,
    `createdById` VARCHAR(40) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,
    `deletedAt` DATETIME(3) NULL,

    INDEX `CrmCompany_orgId_nameNorm_idx`(`orgId`, `nameNorm`),
    INDEX `CrmCompany_orgId_deletedAt_idx`(`orgId`, `deletedAt`),
    UNIQUE INDEX `CrmCompany_orgId_domain_key`(`orgId`, `domain`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `CrmContact` (
    `id` VARCHAR(191) NOT NULL,
    `orgId` VARCHAR(191) NOT NULL,
    `name` VARCHAR(200) NULL,
    `email` VARCHAR(190) NULL,
    `emailNorm` VARCHAR(190) NULL,
    `phone` VARCHAR(40) NULL,
    `phoneNorm` VARCHAR(24) NULL,
    `status` VARCHAR(12) NOT NULL DEFAULT 'lead',
    `source` VARCHAR(24) NULL,
    `assigneeId` VARCHAR(40) NULL,
    `tags` JSON NULL,
    `custom` JSON NULL,
    `lastInteractionAt` DATETIME(3) NULL,
    `convertedAt` DATETIME(3) NULL,
    `mergedIntoId` VARCHAR(40) NULL,
    `createdById` VARCHAR(40) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,
    `deletedAt` DATETIME(3) NULL,

    INDEX `CrmContact_orgId_status_deletedAt_idx`(`orgId`, `status`, `deletedAt`),
    INDEX `CrmContact_orgId_assigneeId_idx`(`orgId`, `assigneeId`),
    INDEX `CrmContact_orgId_lastInteractionAt_idx`(`orgId`, `lastInteractionAt`),
    UNIQUE INDEX `CrmContact_orgId_emailNorm_key`(`orgId`, `emailNorm`),
    UNIQUE INDEX `CrmContact_orgId_phoneNorm_key`(`orgId`, `phoneNorm`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `CrmContactCompany` (
    `contactId` VARCHAR(191) NOT NULL,
    `companyId` VARCHAR(191) NOT NULL,
    `role` VARCHAR(120) NULL,
    `isPrimary` BOOLEAN NOT NULL DEFAULT false,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `CrmContactCompany_companyId_idx`(`companyId`),
    PRIMARY KEY (`contactId`, `companyId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `CrmLead` (
    `id` VARCHAR(191) NOT NULL,
    `orgId` VARCHAR(191) NOT NULL,
    `contactId` VARCHAR(191) NOT NULL,
    `source` VARCHAR(24) NOT NULL DEFAULT 'manual',
    `sourceRef` VARCHAR(120) NULL,
    `service` VARCHAR(160) NULL,
    `summary` VARCHAR(600) NULL,
    `status` VARCHAR(12) NOT NULL DEFAULT 'new',
    `qualification` VARCHAR(8) NOT NULL DEFAULT 'unknown',
    `priority` VARCHAR(8) NOT NULL DEFAULT 'normal',
    `assigneeId` VARCHAR(40) NULL,
    `nextAction` VARCHAR(300) NULL,
    `nextActionAt` DATETIME(3) NULL,
    `custom` JSON NULL,
    `lastInteractionAt` DATETIME(3) NULL,
    `convertedAt` DATETIME(3) NULL,
    `createdById` VARCHAR(40) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,
    `deletedAt` DATETIME(3) NULL,

    INDEX `CrmLead_orgId_status_createdAt_idx`(`orgId`, `status`, `createdAt`),
    INDEX `CrmLead_contactId_idx`(`contactId`),
    INDEX `CrmLead_orgId_assigneeId_idx`(`orgId`, `assigneeId`),
    UNIQUE INDEX `CrmLead_orgId_source_sourceRef_key`(`orgId`, `source`, `sourceRef`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `CrmInteraction` (
    `id` VARCHAR(191) NOT NULL,
    `orgId` VARCHAR(191) NOT NULL,
    `contactId` VARCHAR(191) NOT NULL,
    `leadId` VARCHAR(40) NULL,
    `kind` VARCHAR(16) NOT NULL,
    `refType` VARCHAR(24) NULL,
    `refId` VARCHAR(40) NULL,
    `summary` VARCHAR(600) NOT NULL,
    `body` TEXT NULL,
    `actorId` VARCHAR(40) NULL,
    `occurredAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `CrmInteraction_contactId_occurredAt_idx`(`contactId`, `occurredAt`),
    INDEX `CrmInteraction_orgId_occurredAt_idx`(`orgId`, `occurredAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `CrmDuplicate` (
    `id` VARCHAR(191) NOT NULL,
    `orgId` VARCHAR(191) NOT NULL,
    `aId` VARCHAR(40) NOT NULL,
    `bId` VARCHAR(40) NOT NULL,
    `reason` VARCHAR(40) NOT NULL,
    `status` VARCHAR(10) NOT NULL DEFAULT 'pending',
    `decidedBy` VARCHAR(40) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `CrmDuplicate_orgId_status_idx`(`orgId`, `status`),
    UNIQUE INDEX `CrmDuplicate_orgId_aId_bId_key`(`orgId`, `aId`, `bId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `CrmCustomField` (
    `id` VARCHAR(191) NOT NULL,
    `orgId` VARCHAR(191) NOT NULL,
    `entity` VARCHAR(8) NOT NULL,
    `key` VARCHAR(40) NOT NULL,
    `label` VARCHAR(80) NOT NULL,
    `type` VARCHAR(8) NOT NULL,
    `options` JSON NULL,
    `required` BOOLEAN NOT NULL DEFAULT false,
    `position` INTEGER NOT NULL DEFAULT 0,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `CrmCustomField_orgId_entity_key_key`(`orgId`, `entity`, `key`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `CrmProfile` ADD CONSTRAINT `CrmProfile_orgId_fkey` FOREIGN KEY (`orgId`) REFERENCES `Organization`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `CrmCompany` ADD CONSTRAINT `CrmCompany_orgId_fkey` FOREIGN KEY (`orgId`) REFERENCES `Organization`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `CrmContact` ADD CONSTRAINT `CrmContact_orgId_fkey` FOREIGN KEY (`orgId`) REFERENCES `Organization`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `CrmContactCompany` ADD CONSTRAINT `CrmContactCompany_contactId_fkey` FOREIGN KEY (`contactId`) REFERENCES `CrmContact`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `CrmContactCompany` ADD CONSTRAINT `CrmContactCompany_companyId_fkey` FOREIGN KEY (`companyId`) REFERENCES `CrmCompany`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `CrmLead` ADD CONSTRAINT `CrmLead_orgId_fkey` FOREIGN KEY (`orgId`) REFERENCES `Organization`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `CrmLead` ADD CONSTRAINT `CrmLead_contactId_fkey` FOREIGN KEY (`contactId`) REFERENCES `CrmContact`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `CrmInteraction` ADD CONSTRAINT `CrmInteraction_orgId_fkey` FOREIGN KEY (`orgId`) REFERENCES `Organization`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `CrmInteraction` ADD CONSTRAINT `CrmInteraction_contactId_fkey` FOREIGN KEY (`contactId`) REFERENCES `CrmContact`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `CrmDuplicate` ADD CONSTRAINT `CrmDuplicate_orgId_fkey` FOREIGN KEY (`orgId`) REFERENCES `Organization`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `CrmCustomField` ADD CONSTRAINT `CrmCustomField_orgId_fkey` FOREIGN KEY (`orgId`) REFERENCES `Organization`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

