import { crmCoreEnabled } from '../core/flag';
/** Products, sales, invoices, receipts, commission and the customer portal. Set CRM_SALES=0 (and redeploy) to switch them off. */
export const crmSalesEnabled = () => crmCoreEnabled() && process.env.CRM_SALES !== '0';
