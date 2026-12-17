-- Manual rollback for 25_org_core (not run by any tool). Drops only tables created by this migration.
DROP TABLE `OrgAuditLog`;
DROP TABLE `Invitation`;
DROP TABLE `OrganizationSettings`;
DROP TABLE `Membership`;
DROP TABLE `Organization`;
DROP TABLE `BackfillCheckpoint`;
