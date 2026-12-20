/** Campaign Studio is dark in production until CAMPAIGN_STUDIO=1. Outside production it is on unless CAMPAIGN_STUDIO=0. */
export const studioEnabled = () => process.env.CAMPAIGN_STUDIO === '1' || (process.env.NODE_ENV !== 'production' && process.env.CAMPAIGN_STUDIO !== '0');
