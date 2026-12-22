-- Manual rollback of 47_visibility_content_pipeline. Deletes topics and background jobs (articles are kept).
DROP TABLE IF EXISTS `ContentJob`;
DROP TABLE IF EXISTS `ContentOpportunity`;
