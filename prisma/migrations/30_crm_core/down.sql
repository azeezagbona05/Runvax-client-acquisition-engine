-- Manual rollback for 30_crm_core. Drops only the 8 CRM core tables (child tables first). Export CRM data first: this deletes it.
DROP TABLE IF EXISTS `CrmContactCompany`;
DROP TABLE IF EXISTS `CrmInteraction`;
DROP TABLE IF EXISTS `CrmLead`;
DROP TABLE IF EXISTS `CrmDuplicate`;
DROP TABLE IF EXISTS `CrmCustomField`;
DROP TABLE IF EXISTS `CrmContact`;
DROP TABLE IF EXISTS `CrmCompany`;
DROP TABLE IF EXISTS `CrmProfile`;
-- then: DELETE FROM _prisma_migrations WHERE migration_name = '30_crm_core';
