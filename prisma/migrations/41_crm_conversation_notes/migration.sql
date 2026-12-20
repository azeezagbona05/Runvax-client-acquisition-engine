-- CreateTable
CREATE TABLE `CrmConversationNote` (
    `id` VARCHAR(191) NOT NULL,
    `orgId` VARCHAR(191) NOT NULL,
    `conversationId` VARCHAR(191) NOT NULL,
    `body` TEXT NOT NULL,
    `authorId` VARCHAR(40) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `CrmConversationNote_conversationId_createdAt_idx`(`conversationId`, `createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `CrmConversationNote` ADD CONSTRAINT `CrmConversationNote_conversationId_fkey` FOREIGN KEY (`conversationId`) REFERENCES `CrmConversation`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

