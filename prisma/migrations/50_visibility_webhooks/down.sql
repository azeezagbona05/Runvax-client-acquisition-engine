-- Manual rollback of 50_visibility_webhooks. Deletes all webhook endpoints and their delivery history.
DROP TABLE IF EXISTS `ContentWebhookDelivery`;
DROP TABLE IF EXISTS `ContentWebhook`;
