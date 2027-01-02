-- Manual rollback of 77_crm_sales_workflow. Deploy the earlier code first. Credit notes and notice history are lost, and with them what was credited.
SET FOREIGN_KEY_CHECKS = 0;
DROP TABLE `CrmCustomerNotice`;
DROP TABLE `CrmCreditNote`;
SET FOREIGN_KEY_CHECKS = 1;
ALTER TABLE `CrmSalesSettings` DROP COLUMN `creditPrefix`,
    DROP COLUMN `customerNotices`,
    DROP COLUMN `dueSoonDays`,
    DROP COLUMN `nextCredit`,
    DROP COLUMN `portalCatalogue`,
    DROP COLUMN `terms`;
ALTER TABLE `CrmProduct` DROP COLUMN `inPortal`;
ALTER TABLE `CrmSale` DROP COLUMN `credited`;
ALTER TABLE `CrmInvoice` DROP COLUMN `dueSoonAt`,
    DROP COLUMN `replacesId`;
