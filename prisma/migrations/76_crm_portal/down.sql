-- Manual rollback of 76_crm_portal. Deploy the earlier code first.
SET FOREIGN_KEY_CHECKS = 0;
DROP TABLE `CrmPortalMessage`;
DROP TABLE `CrmPortalAccess`;
DROP TABLE `CrmPortalInvite`;
SET FOREIGN_KEY_CHECKS = 1;
