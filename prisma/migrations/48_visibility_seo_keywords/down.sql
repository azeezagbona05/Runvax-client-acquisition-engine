-- Manual rollback of 48_visibility_seo_keywords. Deletes website checks, their issues and the keyword list.
DROP TABLE IF EXISTS `SeoPage`;
DROP TABLE IF EXISTS `SeoIssue`;
DROP TABLE IF EXISTS `Keyword`;
DROP TABLE IF EXISTS `SeoAudit`;
