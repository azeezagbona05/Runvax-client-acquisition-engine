/** Campaign Studio is on. Set CAMPAIGN_STUDIO=0 (and redeploy) to switch it off, including its public /c/ pages. */
export const studioEnabled = () => process.env.CAMPAIGN_STUDIO !== '0';
