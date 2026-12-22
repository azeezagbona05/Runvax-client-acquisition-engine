-- API key scopes and expiry. Additive only: two nullable columns on ContentApiKey.
-- scopes NULL = a key made before scopes existed; it keeps its old power (read published content) and nothing more.
ALTER TABLE `ContentApiKey` ADD COLUMN `scopes` JSON NULL, ADD COLUMN `expiresAt` DATETIME(3) NULL;
