-- CRM: the customer portal (invitations, access, messages).
-- Additive: new tables only. Apply BEFORE deploying the code. No existing table or row is changed.
-- CreateTable
CREATE TABLE `CrmPortalInvite` (
    `id` VARCHAR(191) NOT NULL,
    `orgId` VARCHAR(191) NOT NULL,
    `contactId` VARCHAR(40) NOT NULL,
    `email` VARCHAR(190) NOT NULL,
    `tokenHash` CHAR(64) NOT NULL,
    `liveKey` VARCHAR(120) NULL,
    `status` VARCHAR(9) NOT NULL DEFAULT 'pending',
    `expiresAt` DATETIME(3) NOT NULL,
    `invitedById` VARCHAR(40) NULL,
    `acceptedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `CrmPortalInvite_tokenHash_key`(`tokenHash`),
    UNIQUE INDEX `CrmPortalInvite_liveKey_key`(`liveKey`),
    INDEX `CrmPortalInvite_orgId_contactId_createdAt_idx`(`orgId`, `contactId`, `createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `CrmPortalAccess` (
    `id` VARCHAR(191) NOT NULL,
    `orgId` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(40) NOT NULL,
    `contactId` VARCHAR(40) NOT NULL,
    `status` VARCHAR(7) NOT NULL DEFAULT 'active',
    `invitedById` VARCHAR(40) NULL,
    `lastSeenAt` DATETIME(3) NULL,
    `revokedById` VARCHAR(40) NULL,
    `revokedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `CrmPortalAccess_userId_status_idx`(`userId`, `status`),
    INDEX `CrmPortalAccess_orgId_contactId_idx`(`orgId`, `contactId`),
    UNIQUE INDEX `CrmPortalAccess_orgId_userId_key`(`orgId`, `userId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `CrmPortalMessage` (
    `id` VARCHAR(191) NOT NULL,
    `orgId` VARCHAR(191) NOT NULL,
    `contactId` VARCHAR(40) NOT NULL,
    `kind` VARCHAR(7) NOT NULL DEFAULT 'message',
    `fromUserId` VARCHAR(40) NULL,
    `fromStaff` BOOLEAN NOT NULL DEFAULT false,
    `body` TEXT NOT NULL,
    `href` VARCHAR(200) NULL,
    `dedupeKey` VARCHAR(120) NULL,
    `readAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `CrmPortalMessage_orgId_contactId_createdAt_idx`(`orgId`, `contactId`, `createdAt`),
    UNIQUE INDEX `CrmPortalMessage_orgId_dedupeKey_key`(`orgId`, `dedupeKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `CrmPortalInvite` ADD CONSTRAINT `CrmPortalInvite_orgId_fkey` FOREIGN KEY (`orgId`) REFERENCES `Organization`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `CrmPortalAccess` ADD CONSTRAINT `CrmPortalAccess_orgId_fkey` FOREIGN KEY (`orgId`) REFERENCES `Organization`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `CrmPortalMessage` ADD CONSTRAINT `CrmPortalMessage_orgId_fkey` FOREIGN KEY (`orgId`) REFERENCES `Organization`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

