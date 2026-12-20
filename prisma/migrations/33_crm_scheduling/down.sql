-- Manual rollback for 33_crm_scheduling. Drops only the scheduling tables. Export appointments first: this deletes them.
DROP TABLE IF EXISTS `CrmBookingAttempt`;
DROP TABLE IF EXISTS `CrmAppointment`;
DROP TABLE IF EXISTS `CrmBlockedTime`;
DROP TABLE IF EXISTS `CrmAvailabilityRule`;
DROP TABLE IF EXISTS `CrmStaffService`;
DROP TABLE IF EXISTS `CrmStaff`;
DROP TABLE IF EXISTS `CrmService`;
DROP TABLE IF EXISTS `CrmLocation`;
DROP TABLE IF EXISTS `CrmSchedulingSettings`;
-- then: DELETE FROM _prisma_migrations WHERE migration_name = '33_crm_scheduling';
