-- Rollback for 35_crm_automation. Drops only the automation tables and the contact opt-out column.
DROP TABLE IF EXISTS `CrmAutomationSend`;
DROP TABLE IF EXISTS `CrmAutomationRun`;
DROP TABLE IF EXISTS `CrmAutomationStep`;
DROP TABLE IF EXISTS `CrmAutomation`;
ALTER TABLE `CrmContact` DROP COLUMN `emailOptOutAt`;
