import { studioEnabled } from '../flag';

/** Website forms are dark in production until CAMPAIGN_EMBED=1 (and Campaign Studio is on). Outside production they are on unless CAMPAIGN_EMBED=0. */
export const embedEnabled = () => studioEnabled() && (process.env.CAMPAIGN_EMBED === '1' || (process.env.NODE_ENV !== 'production' && process.env.CAMPAIGN_EMBED !== '0'));
