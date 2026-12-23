-- Activity logs: extends the existing append-only OrgAuditLog. Additive only (new nullable columns, one widened column, new indexes).
-- Rollback: DROP the added indexes and columns; set actorType back to VARCHAR(8) (no value longer than 8 characters exists before this feature ships).
ALTER TABLE `OrgAuditLog`
  MODIFY `actorType` VARCHAR(12) NOT NULL,
  ADD COLUMN `actorRole` VARCHAR(12) NULL,
  ADD COLUMN `actorLabel` VARCHAR(80) NULL,
  ADD COLUMN `category` VARCHAR(16) NULL,
  ADD COLUMN `stream` VARCHAR(8) NOT NULL DEFAULT 'activity',
  ADD COLUMN `dedupeKey` VARCHAR(120) NULL,
  ADD COLUMN `targetName` VARCHAR(120) NULL,
  ADD COLUMN `description` VARCHAR(240) NULL,
  ADD COLUMN `beforeState` JSON NULL,
  ADD COLUMN `afterState` JSON NULL,
  ADD COLUMN `outcome` VARCHAR(8) NOT NULL DEFAULT 'success',
  ADD COLUMN `requestId` VARCHAR(40) NULL,
  ADD COLUMN `userAgent` VARCHAR(160) NULL;
CREATE INDEX `OrgAuditLog_orgId_category_at_idx` ON `OrgAuditLog`(`orgId`, `category`, `at`);
CREATE INDEX `OrgAuditLog_orgId_actorId_at_idx` ON `OrgAuditLog`(`orgId`, `actorId`, `at`);
CREATE INDEX `OrgAuditLog_orgId_targetType_at_idx` ON `OrgAuditLog`(`orgId`, `targetType`, `at`);
CREATE INDEX `OrgAuditLog_orgId_stream_at_idx` ON `OrgAuditLog`(`orgId`, `stream`, `at`);
CREATE UNIQUE INDEX `OrgAuditLog_dedupeKey_key` ON `OrgAuditLog`(`dedupeKey`);
-- Rollback: also DROP INDEX OrgAuditLog_dedupeKey_key and OrgAuditLog_orgId_stream_at_idx, and the stream / dedupeKey columns.
-- Files rows written before this feature under a category (only rows whose category is still NULL are touched; nothing else is changed).
UPDATE `OrgAuditLog` SET `category` = CASE
  WHEN `action` LIKE 'member.%' OR `action` LIKE 'invitation.%' THEN 'team'
  WHEN `action` LIKE 'prospect.%' THEN 'prospecting'
  WHEN `action` LIKE 'integration.%' THEN 'campaigns'
  WHEN `action` LIKE 'content.key%' OR `action` LIKE 'content.webhook%' THEN 'developer'
  WHEN `action` LIKE 'content.%' OR `action` LIKE 'seo.%' THEN 'visibility'
  WHEN `action` LIKE 'domain.%' OR `action` LIKE 'dns.%' THEN 'infrastructure'
  ELSE 'organization' END
WHERE `category` IS NULL;
UPDATE `OrgAuditLog` SET `stream` = 'security' WHERE `action` LIKE 'invitation.%' OR `action` LIKE 'member.%' OR `action` LIKE 'content.key%' OR `action` LIKE 'content.webhook.%' OR `action` LIKE 'domain.%' OR `action` LIKE 'dns.%' OR `action` LIKE 'integration.%' OR `action` IN ('prospect.deleted','content.settings');
