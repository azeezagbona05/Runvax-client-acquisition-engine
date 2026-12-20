-- Manual rollback of 42_crm_task_details. Discards task descriptions, notes, priorities and enquiry links.
ALTER TABLE `CrmContactTask` DROP COLUMN `description`, DROP COLUMN `notes`, DROP COLUMN `priority`, DROP COLUMN `leadId`, DROP COLUMN `source`;
