-- MCP connections: AI assistants (ChatGPT, Claude and others) signed in with OAuth.
-- Additive only: six new tables, no existing table or row is changed. Apply BEFORE setting MCP_CONNECTIONS=1 (after 70_crm_booking_page).
-- CreateTable
CREATE TABLE `McpClient` (
    `id` VARCHAR(191) NOT NULL,
    `clientId` VARCHAR(255) NOT NULL,
    `kind` VARCHAR(4) NOT NULL,
    `name` VARCHAR(120) NOT NULL,
    `redirectUris` JSON NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `refreshedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `lastUsedAt` DATETIME(3) NULL,

    UNIQUE INDEX `McpClient_clientId_key`(`clientId`),
    INDEX `McpClient_lastUsedAt_createdAt_idx`(`lastUsedAt`, `createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `McpConnection` (
    `id` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `clientId` VARCHAR(255) NOT NULL,
    `clientName` VARCHAR(120) NOT NULL,
    `clientHost` VARCHAR(120) NOT NULL,
    `businessAccountId` VARCHAR(40) NULL,
    `scopes` JSON NOT NULL,
    `status` VARCHAR(8) NOT NULL DEFAULT 'pending',
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `lastUsedAt` DATETIME(3) NULL,
    `revokedAt` DATETIME(3) NULL,
    `revokedById` VARCHAR(40) NULL,
    `revokedReason` VARCHAR(40) NULL,

    INDEX `McpConnection_userId_status_idx`(`userId`, `status`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `McpConnectionOrg` (
    `connectionId` VARCHAR(191) NOT NULL,
    `orgId` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `revokedAt` DATETIME(3) NULL,
    `revokedById` VARCHAR(40) NULL,

    INDEX `McpConnectionOrg_orgId_revokedAt_idx`(`orgId`, `revokedAt`),
    PRIMARY KEY (`connectionId`, `orgId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `McpToken` (
    `id` VARCHAR(191) NOT NULL,
    `connectionId` VARCHAR(191) NOT NULL,
    `kind` VARCHAR(7) NOT NULL,
    `hash` VARCHAR(64) NOT NULL,
    `expiresAt` DATETIME(3) NOT NULL,
    `usedAt` DATETIME(3) NULL,
    `redirectUri` VARCHAR(500) NULL,
    `codeChallenge` VARCHAR(64) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `McpToken_hash_key`(`hash`),
    INDEX `McpToken_connectionId_kind_idx`(`connectionId`, `kind`),
    INDEX `McpToken_expiresAt_idx`(`expiresAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `McpCallLog` (
    `id` BIGINT NOT NULL AUTO_INCREMENT,
    `connectionId` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(40) NOT NULL,
    `orgId` VARCHAR(40) NULL,
    `accountId` VARCHAR(40) NULL,
    `clientName` VARCHAR(120) NOT NULL,
    `tool` VARCHAR(64) NOT NULL,
    `action` VARCHAR(8) NOT NULL,
    `status` VARCHAR(8) NOT NULL,
    `error` VARCHAR(24) NULL,
    `ms` INTEGER NOT NULL,
    `refs` JSON NULL,
    `requestId` VARCHAR(40) NOT NULL,
    `at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `McpCallLog_connectionId_at_idx`(`connectionId`, `at`),
    INDEX `McpCallLog_orgId_at_idx`(`orgId`, `at`),
    INDEX `McpCallLog_at_idx`(`at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `McpIdempotency` (
    `key` VARCHAR(64) NOT NULL,
    `connectionId` VARCHAR(191) NOT NULL,
    `argsHash` VARCHAR(64) NOT NULL,
    `result` JSON NULL,
    `expiresAt` DATETIME(3) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `McpIdempotency_connectionId_idx`(`connectionId`),
    INDEX `McpIdempotency_expiresAt_idx`(`expiresAt`),
    PRIMARY KEY (`key`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `McpConnectionOrg` ADD CONSTRAINT `McpConnectionOrg_connectionId_fkey` FOREIGN KEY (`connectionId`) REFERENCES `McpConnection`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `McpConnectionOrg` ADD CONSTRAINT `McpConnectionOrg_orgId_fkey` FOREIGN KEY (`orgId`) REFERENCES `Organization`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `McpToken` ADD CONSTRAINT `McpToken_connectionId_fkey` FOREIGN KEY (`connectionId`) REFERENCES `McpConnection`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `McpCallLog` ADD CONSTRAINT `McpCallLog_connectionId_fkey` FOREIGN KEY (`connectionId`) REFERENCES `McpConnection`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `McpIdempotency` ADD CONSTRAINT `McpIdempotency_connectionId_fkey` FOREIGN KEY (`connectionId`) REFERENCES `McpConnection`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
