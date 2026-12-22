-- Manual rollback of 51_api_key_scopes. Run only if nothing needs key scopes or expiry. Keys keep working as before (read published content).
ALTER TABLE `ContentApiKey` DROP COLUMN `scopes`, DROP COLUMN `expiresAt`;
