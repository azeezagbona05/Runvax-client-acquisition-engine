-- CreateTable
CREATE TABLE `Organization` (
    `id` VARCHAR(191) NOT NULL,
    `name` VARCHAR(160) NOT NULL,
    `slug` VARCHAR(64) NOT NULL,
    `kind` VARCHAR(12) NOT NULL DEFAULT 'business',
    `status` VARCHAR(12) NOT NULL DEFAULT 'active',
    `legacyOwnerUserId` VARCHAR(40) NULL,
    `createdById` VARCHAR(40) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,
    `closedAt` DATETIME(3) NULL,
    `purgeAfter` DATETIME(3) NULL,

    UNIQUE INDEX `Organization_slug_key`(`slug`),
    UNIQUE INDEX `Organization_legacyOwnerUserId_key`(`legacyOwnerUserId`),
    INDEX `Organization_status_purgeAfter_idx`(`status`, `purgeAfter`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `Membership` (
    `id` VARCHAR(191) NOT NULL,
    `orgId` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `role` VARCHAR(12) NOT NULL,
    `status` VARCHAR(12) NOT NULL DEFAULT 'active',
    `locationIds` JSON NULL,
    `invitedById` VARCHAR(40) NULL,
    `joinedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `Membership_userId_status_idx`(`userId`, `status`),
    INDEX `Membership_orgId_role_status_idx`(`orgId`, `role`, `status`),
    UNIQUE INDEX `Membership_orgId_userId_key`(`orgId`, `userId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `Invitation` (
    `id` VARCHAR(191) NOT NULL,
    `orgId` VARCHAR(191) NOT NULL,
    `email` VARCHAR(190) NOT NULL,
    `role` VARCHAR(12) NOT NULL,
    `tokenHash` VARCHAR(64) NOT NULL,
    `status` VARCHAR(10) NOT NULL DEFAULT 'pending',
    `pendingKey` VARCHAR(250) NULL,
    `invitedById` VARCHAR(40) NOT NULL,
    `expiresAt` DATETIME(3) NOT NULL,
    `acceptedByUserId` VARCHAR(40) NULL,
    `acceptedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `Invitation_tokenHash_key`(`tokenHash`),
    INDEX `Invitation_orgId_status_idx`(`orgId`, `status`),
    INDEX `Invitation_email_status_idx`(`email`, `status`),
    INDEX `Invitation_expiresAt_idx`(`expiresAt`),
    UNIQUE INDEX `Invitation_pendingKey_key`(`pendingKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `OrganizationSettings` (
    `orgId` VARCHAR(191) NOT NULL,
    `businessName` VARCHAR(160) NULL,
    `website` VARCHAR(255) NULL,
    `timezone` VARCHAR(64) NOT NULL DEFAULT 'UTC',
    `country` VARCHAR(2) NULL,
    `senderProfile` JSON NULL,
    `sendWindow` JSON NULL,
    `branding` JSON NULL,
    `features` JSON NULL,
    `updatedAt` DATETIME(3) NOT NULL,

    PRIMARY KEY (`orgId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `OrgAuditLog` (
    `id` VARCHAR(191) NOT NULL,
    `orgId` VARCHAR(191) NOT NULL,
    `actorType` VARCHAR(8) NOT NULL,
    `actorId` VARCHAR(40) NULL,
    `action` VARCHAR(48) NOT NULL,
    `targetType` VARCHAR(24) NULL,
    `targetId` VARCHAR(40) NULL,
    `meta` JSON NULL,
    `ip` VARCHAR(45) NULL,
    `at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `OrgAuditLog_orgId_at_idx`(`orgId`, `at`),
    INDEX `OrgAuditLog_orgId_action_at_idx`(`orgId`, `action`, `at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `BackfillCheckpoint` (
    `job` VARCHAR(60) NOT NULL,
    `cursor` VARCHAR(80) NULL,
    `status` VARCHAR(10) NOT NULL DEFAULT 'idle',
    `processed` BIGINT NOT NULL DEFAULT 0,
    `failed` BIGINT NOT NULL DEFAULT 0,
    `startedAt` DATETIME(3) NULL,
    `updatedAt` DATETIME(3) NOT NULL,

    PRIMARY KEY (`job`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `Membership` ADD CONSTRAINT `Membership_orgId_fkey` FOREIGN KEY (`orgId`) REFERENCES `Organization`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Membership` ADD CONSTRAINT `Membership_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Invitation` ADD CONSTRAINT `Invitation_orgId_fkey` FOREIGN KEY (`orgId`) REFERENCES `Organization`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `OrganizationSettings` ADD CONSTRAINT `OrganizationSettings_orgId_fkey` FOREIGN KEY (`orgId`) REFERENCES `Organization`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `OrgAuditLog` ADD CONSTRAINT `OrgAuditLog_orgId_fkey` FOREIGN KEY (`orgId`) REFERENCES `Organization`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

