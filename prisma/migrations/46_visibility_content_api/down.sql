-- Manual rollback of 46_visibility_content_api. Deletes the content library (articles, categories, tags), API keys and the request log.
-- The original agent posts (CustomAgentPost) are never touched by this migration, so nothing is lost that cannot be copied again by the backfill.
DROP TABLE IF EXISTS `ContentApiRequestLog`;
DROP TABLE IF EXISTS `ContentApiKey`;
DROP TABLE IF EXISTS `BlogPostCategory`;
DROP TABLE IF EXISTS `BlogPostTag`;
DROP TABLE IF EXISTS `BlogPost`;
DROP TABLE IF EXISTS `BlogCategory`;
DROP TABLE IF EXISTS `BlogTag`;
