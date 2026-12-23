-- Index for Telegram analytics (date-range reads per bot). Additive. Rollback: DROP INDEX TelegramUpdate_botId_receivedAt_idx ON TelegramUpdate;
CREATE INDEX `TelegramUpdate_botId_receivedAt_idx` ON `TelegramUpdate`(`botId`, `receivedAt`);
