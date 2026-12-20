-- Manual rollback of 40_crm_profile_fields. Discards contact addresses and company owners.
ALTER TABLE `CrmContact` DROP COLUMN `address`;
ALTER TABLE `CrmCompany` DROP COLUMN `assigneeId`;
