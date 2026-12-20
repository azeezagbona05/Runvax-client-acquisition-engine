-- Manual rollback of 43_crm_pipeline. Discards pipelines, stages and opportunities.
ALTER TABLE `CrmContactTask` DROP COLUMN `opportunityId`;
DROP TABLE `CrmOpportunity`;
DROP TABLE `CrmStage`;
DROP TABLE `CrmPipeline`;
