/** The CRM core is dark in production until CRM_CORE=1. Outside production it is on unless CRM_CORE=0. */
export const crmCoreEnabled = () => process.env.CRM_CORE === '1' || (process.env.NODE_ENV !== 'production' && process.env.CRM_CORE !== '0');
