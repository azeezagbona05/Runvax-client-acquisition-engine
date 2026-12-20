-- CreateTable
CREATE TABLE `CrmContactTask` (
    `id` VARCHAR(191) NOT NULL,
    `orgId` VARCHAR(191) NOT NULL,
    `contactId` VARCHAR(191) NOT NULL,
    `title` VARCHAR(300) NOT NULL,
    `dueAt` DATETIME(3) NULL,
    `assigneeId` VARCHAR(40) NULL,
    `doneAt` DATETIME(3) NULL,
    `doneById` VARCHAR(40) NULL,
    `createdById` VARCHAR(40) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `CrmContactTask_orgId_doneAt_dueAt_idx`(`orgId`, `doneAt`, `dueAt`),
    INDEX `CrmContactTask_contactId_idx`(`contactId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `CrmContactTask` ADD CONSTRAINT `CrmContactTask_orgId_fkey` FOREIGN KEY (`orgId`) REFERENCES `Organization`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `CrmContactTask` ADD CONSTRAINT `CrmContactTask_contactId_fkey` FOREIGN KEY (`contactId`) REFERENCES `CrmContact`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

