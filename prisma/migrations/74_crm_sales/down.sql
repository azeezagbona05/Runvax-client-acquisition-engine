-- Manual rollback of 74_crm_sales. Deploy the earlier code first.
-- This removes every recorded sale, payment, invoice and receipt. Export them first.
SET FOREIGN_KEY_CHECKS = 0;
DROP TABLE `CrmReceipt`;
DROP TABLE `CrmInvoice`;
DROP TABLE `CrmPayment`;
DROP TABLE `CrmSaleItem`;
DROP TABLE `CrmSale`;
SET FOREIGN_KEY_CHECKS = 1;
