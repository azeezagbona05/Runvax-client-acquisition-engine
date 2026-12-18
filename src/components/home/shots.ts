/**
 * Product screenshots on the home page. Every one is the real app, captured with Playwright
 * from a local demo account (scripts/home-shots/capture.mjs): real search results from live
 * listings, phone numbers masked, no customer data. Re-run the script after UI changes.
 */
export type ShotId = 'discover' | 'identify' | 'organize' | 'campaign' | 'engage' | 'agents' | 'convert' | 'career';

export const SHOTS: Record<ShotId, { src: string; path: string; alt: string; caption: string; w: number; h: number }> = {
  discover: { src: '/home/discover.jpg', path: 'runvax.com/client-acquisition/find', w: 1440, h: 900, alt: 'Find Prospects: a live search for businesses with results ranked in a table', caption: 'Find Prospects, with results from a live search' },
  identify: { src: '/home/identify.jpg', path: 'runvax.com/client-acquisition/find', w: 1440, h: 900, alt: 'Finding the contact for a business: owner name and email lookup', caption: 'Looking up who runs a business, and their email' },
  organize: { src: '/home/organize.jpg', path: 'runvax.com/client-acquisition/leads', w: 1440, h: 900, alt: 'Lead Lists: saved prospects organised into lists', caption: 'Lead Lists' },
  campaign: { src: '/home/campaign.jpg', path: 'runvax.com/client-acquisition/campaigns', w: 1440, h: 900, alt: 'A campaign with its leads, emails and sending settings', caption: 'A campaign, ready to review and run' },
  engage:   { src: '/home/engage.jpg', path: 'runvax.com/client-acquisition/automation', w: 1440, h: 900, alt: 'Automation Builder: a goal typed in plain words turned into an email sequence', caption: 'Automation Builder: from a sentence to a sequence' },
  agents:   { src: '/home/agents.jpg', path: 'runvax.com/client-acquisition/agents', w: 1440, h: 900, alt: 'AI Agents: building a receptionist or visibility agent', caption: 'AI Agents: Receptionist and Visibility' },
  convert:  { src: '/home/convert.jpg', path: 'runvax.com/client-acquisition/inbox', w: 1440, h: 900, alt: 'Inbox and Opportunities: replies sorted by intent', caption: 'Inbox & Opportunities' },
  career:   { src: '/home/career.jpg', path: 'runvax.com/client-acquisition/career', w: 1440, h: 900, alt: 'Career Agent: CV profile, job matches and applications', caption: 'Career Agent' },
};
