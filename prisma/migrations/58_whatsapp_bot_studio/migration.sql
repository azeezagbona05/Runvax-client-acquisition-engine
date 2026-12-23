-- WhatsApp Bot Studio: organization-owned WhatsApp Business connections (Meta Embedded Signup), numbers, contacts, deployments, webhook inbox, delivery state, templates and OAuth state.
-- Additive only (eight new tables, nothing existing is touched). The older outreach WhatsApp credentials are not affected.
-- Rollback: DROP TABLE WhatsAppMessage; DROP TABLE WhatsAppDeployment; DROP TABLE WhatsAppPhoneNumber; DROP TABLE WhatsAppTemplate; DROP TABLE WhatsAppConnection; DROP TABLE WhatsAppEvent; DROP TABLE WhatsAppContact; DROP TABLE WhatsAppOAuthState;
-- CreateTable
CREATE TABLE `WhatsAppConnection` (
    `id` VARCHAR(191) NOT NULL,
    `orgId` VARCHAR(191) NOT NULL,
    `wabaId` VARCHAR(40) NOT NULL,
    `liveKey` VARCHAR(40) NULL,
    `wabaName` VARCHAR(190) NULL,
    `sealedToken` TEXT NULL,
    `tokenExpiresAt` DATETIME(3) NULL,
    `status` VARCHAR(20) NOT NULL DEFAULT 'pending',
    `businessVerification` VARCHAR(40) NULL,
    `connectedById` VARCHAR(40) NULL,
    `connectedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `lastSyncAt` DATETIME(3) NULL,
    `lastWebhookAt` DATETIME(3) NULL,
    `lastErrorAt` DATETIME(3) NULL,
    `lastErrorCode` VARCHAR(40) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,
    `disconnectedAt` DATETIME(3) NULL,

    UNIQUE INDEX `WhatsAppConnection_liveKey_key`(`liveKey`),
    INDEX `WhatsAppConnection_orgId_status_idx`(`orgId`, `status`),
    INDEX `WhatsAppConnection_wabaId_idx`(`wabaId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `WhatsAppPhoneNumber` (
    `id` VARCHAR(191) NOT NULL,
    `orgId` VARCHAR(191) NOT NULL,
    `connectionId` VARCHAR(191) NOT NULL,
    `phoneNumberId` VARCHAR(40) NOT NULL,
    `liveKey` VARCHAR(40) NULL,
    `displayPhone` VARCHAR(40) NULL,
    `verifiedName` VARCHAR(190) NULL,
    `qualityRating` VARCHAR(16) NULL,
    `messagingTier` VARCHAR(32) NULL,
    `metaStatus` VARCHAR(32) NULL,
    `coexistence` BOOLEAN NOT NULL DEFAULT false,
    `lastSyncAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `WhatsAppPhoneNumber_liveKey_key`(`liveKey`),
    INDEX `WhatsAppPhoneNumber_orgId_idx`(`orgId`),
    INDEX `WhatsAppPhoneNumber_connectionId_idx`(`connectionId`),
    INDEX `WhatsAppPhoneNumber_phoneNumberId_idx`(`phoneNumberId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `WhatsAppDeployment` (
    `id` VARCHAR(191) NOT NULL,
    `orgId` VARCHAR(191) NOT NULL,
    `phoneRowId` VARCHAR(191) NOT NULL,
    `agentId` VARCHAR(40) NULL,
    `name` VARCHAR(120) NOT NULL,
    `status` VARCHAR(10) NOT NULL DEFAULT 'draft',
    `activeKey` VARCHAR(40) NULL,
    `settings` JSON NULL,
    `createdById` VARCHAR(40) NULL,
    `activatedAt` DATETIME(3) NULL,
    `lastMessageAt` DATETIME(3) NULL,
    `lastErrorAt` DATETIME(3) NULL,
    `lastErrorCode` VARCHAR(40) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,
    `deletedAt` DATETIME(3) NULL,

    UNIQUE INDEX `WhatsAppDeployment_activeKey_key`(`activeKey`),
    INDEX `WhatsAppDeployment_orgId_status_idx`(`orgId`, `status`),
    INDEX `WhatsAppDeployment_agentId_idx`(`agentId`),
    INDEX `WhatsAppDeployment_phoneRowId_idx`(`phoneRowId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `WhatsAppEvent` (
    `id` VARCHAR(191) NOT NULL,
    `phoneNumberId` VARCHAR(40) NOT NULL,
    `eventKey` VARCHAR(160) NOT NULL,
    `waId` VARCHAR(24) NULL,
    `kind` VARCHAR(10) NOT NULL,
    `status` VARCHAR(10) NOT NULL DEFAULT 'new',
    `attempts` INTEGER NOT NULL DEFAULT 0,
    `nextAttemptAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `lockedAt` DATETIME(3) NULL,
    `payload` JSON NOT NULL,
    `reply` TEXT NULL,
    `lastError` VARCHAR(300) NULL,
    `receivedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `processedAt` DATETIME(3) NULL,

    INDEX `WhatsAppEvent_status_nextAttemptAt_idx`(`status`, `nextAttemptAt`),
    INDEX `WhatsAppEvent_phoneNumberId_receivedAt_idx`(`phoneNumberId`, `receivedAt`),
    INDEX `WhatsAppEvent_phoneNumberId_waId_status_idx`(`phoneNumberId`, `waId`, `status`),
    UNIQUE INDEX `WhatsAppEvent_phoneNumberId_eventKey_key`(`phoneNumberId`, `eventKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `WhatsAppMessage` (
    `id` VARCHAR(191) NOT NULL,
    `orgId` VARCHAR(191) NOT NULL,
    `phoneRowId` VARCHAR(191) NOT NULL,
    `waId` VARCHAR(24) NOT NULL,
    `chatId` VARCHAR(40) NULL,
    `direction` VARCHAR(3) NOT NULL,
    `providerMessageId` VARCHAR(120) NOT NULL,
    `type` VARCHAR(16) NOT NULL DEFAULT 'text',
    `status` VARCHAR(10) NOT NULL,
    `templateName` VARCHAR(120) NULL,
    `errorCode` VARCHAR(20) NULL,
    `errorTitle` VARCHAR(200) NULL,
    `sentAt` DATETIME(3) NULL,
    `deliveredAt` DATETIME(3) NULL,
    `readAt` DATETIME(3) NULL,
    `failedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `WhatsAppMessage_orgId_createdAt_idx`(`orgId`, `createdAt`),
    INDEX `WhatsAppMessage_phoneRowId_waId_createdAt_idx`(`phoneRowId`, `waId`, `createdAt`),
    UNIQUE INDEX `WhatsAppMessage_phoneRowId_providerMessageId_key`(`phoneRowId`, `providerMessageId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `WhatsAppContact` (
    `id` VARCHAR(191) NOT NULL,
    `orgId` VARCHAR(191) NOT NULL,
    `phoneRowId` VARCHAR(40) NOT NULL,
    `waId` VARCHAR(24) NOT NULL,
    `profileName` VARCHAR(160) NULL,
    `crmContactId` VARCHAR(40) NULL,
    `firstSeenAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `lastSeenAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `lastInboundAt` DATETIME(3) NULL,

    INDEX `WhatsAppContact_orgId_lastSeenAt_idx`(`orgId`, `lastSeenAt`),
    INDEX `WhatsAppContact_crmContactId_idx`(`crmContactId`),
    UNIQUE INDEX `WhatsAppContact_phoneRowId_waId_key`(`phoneRowId`, `waId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `WhatsAppTemplate` (
    `id` VARCHAR(191) NOT NULL,
    `orgId` VARCHAR(191) NOT NULL,
    `connectionId` VARCHAR(191) NOT NULL,
    `metaTemplateId` VARCHAR(40) NULL,
    `name` VARCHAR(120) NOT NULL,
    `language` VARCHAR(12) NOT NULL,
    `category` VARCHAR(20) NULL,
    `status` VARCHAR(20) NOT NULL,
    `components` JSON NULL,
    `rejectedReason` VARCHAR(300) NULL,
    `syncedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `WhatsAppTemplate_orgId_status_idx`(`orgId`, `status`),
    UNIQUE INDEX `WhatsAppTemplate_connectionId_name_language_key`(`connectionId`, `name`, `language`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `WhatsAppOAuthState` (
    `id` VARCHAR(191) NOT NULL,
    `orgId` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(40) NOT NULL,
    `stateHash` VARCHAR(64) NOT NULL,
    `expiresAt` DATETIME(3) NOT NULL,
    `usedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `WhatsAppOAuthState_stateHash_key`(`stateHash`),
    INDEX `WhatsAppOAuthState_expiresAt_idx`(`expiresAt`),
    INDEX `WhatsAppOAuthState_orgId_userId_idx`(`orgId`, `userId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `WhatsAppPhoneNumber` ADD CONSTRAINT `WhatsAppPhoneNumber_connectionId_fkey` FOREIGN KEY (`connectionId`) REFERENCES `WhatsAppConnection`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `WhatsAppDeployment` ADD CONSTRAINT `WhatsAppDeployment_phoneRowId_fkey` FOREIGN KEY (`phoneRowId`) REFERENCES `WhatsAppPhoneNumber`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `WhatsAppMessage` ADD CONSTRAINT `WhatsAppMessage_phoneRowId_fkey` FOREIGN KEY (`phoneRowId`) REFERENCES `WhatsAppPhoneNumber`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `WhatsAppTemplate` ADD CONSTRAINT `WhatsAppTemplate_connectionId_fkey` FOREIGN KEY (`connectionId`) REFERENCES `WhatsAppConnection`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

