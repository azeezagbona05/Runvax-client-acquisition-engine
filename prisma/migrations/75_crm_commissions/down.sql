-- Manual rollback of 75_crm_commissions. Deploy the earlier code first.
-- This removes every recorded commission. Export them first.
SET FOREIGN_KEY_CHECKS = 0;
DROP TABLE `CrmCommission`;
DROP TABLE `CrmCommissionRule`;
SET FOREIGN_KEY_CHECKS = 1;
