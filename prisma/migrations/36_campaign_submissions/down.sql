-- Manual rollback for 36_campaign_submissions. Drops only the CampaignSubmission table (attribution and consent records for landing-page enquiries). The CRM contacts and leads those enquiries created are NOT touched.
DROP TABLE IF EXISTS `CampaignSubmission`;
-- then: DELETE FROM _prisma_migrations WHERE migration_name = '36_campaign_submissions';
