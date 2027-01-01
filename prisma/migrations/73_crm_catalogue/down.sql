-- Manual rollback of 73_crm_catalogue. Deploy the earlier code first.
SET FOREIGN_KEY_CHECKS = 0;
DROP TABLE `CrmFileBlob`;
DROP TABLE `CrmFile`;
DROP TABLE `CrmProduct`;
DROP TABLE `CrmProductCategory`;
DROP TABLE `CrmUnit`;
DROP TABLE `CrmTeamInvite`;
DROP TABLE `CrmTeamProfile`;
DROP TABLE `CrmRole`;
DROP TABLE `CrmSalesSettings`;
SET FOREIGN_KEY_CHECKS = 1;
