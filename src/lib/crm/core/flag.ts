/** The CRM core is on. Set CRM_CORE=0 (and redeploy) to switch it off. */
export const crmCoreEnabled = () => process.env.CRM_CORE !== '0';
