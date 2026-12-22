/** Campaign Studio data shapes. Everything stored in CampaignStudio.brief / strategy / adContent is passed through the sanitisers in ./sanitize. */

export const OBJECTIVES = ['enquiries', 'appointments', 'sales', 'signups', 'calls'] as const;
export type Objective = (typeof OBJECTIVES)[number];
export const OBJECTIVE_LABEL: Record<Objective, string> = {
  enquiries: 'Get enquiries', appointments: 'Book appointments', sales: 'Make sales', signups: 'Get sign-ups', calls: 'Get phone calls',
};

export const CHANNELS = ['meta', 'google', 'tiktok', 'linkedin'] as const;
export type Channel = (typeof CHANNELS)[number];
export const CHANNEL_LABEL: Record<Channel, string> = { meta: 'Meta (Facebook and Instagram)', google: 'Google Ads', tiktok: 'TikTok', linkedin: 'LinkedIn' };

/** What the user told us. Nothing here is invented: missing values stay empty and are listed in `missing`. */
export interface StudioBrief {
  business: string; offer: string; objective: Objective; location: string; audience: string; notes: string;
}

export interface StudioStrategy {
  name: string;
  objective: Objective;
  audience: string;
  geo: string[];
  painPoints: string[];
  valueProposition: string;
  cta: string;
  channels: Array<{ channel: Channel; why: string }>;
  messaging: string[];
}

export interface PlatformVariant { primaryText: string; headline: string; description: string; cta: string }
export interface StudioAdContent {
  primaryText: string[];
  headlines: string[];
  descriptions: string[];
  ctas: string[];
  creativeConcepts: string[];
  imagePrompts: string[];
  videoConcepts: string[];
  /** Copy cut to each platform's rules (Google headlines 30 characters, descriptions 90; Meta headline 40). */
  platforms: Partial<Record<Channel, { variants: PlatformVariant[] }>>;
}

export interface StudioPlan { brief: StudioBrief; strategy: StudioStrategy; adContent: StudioAdContent; missing: string[]; source: 'ai' | 'rules'; notice?: string }

/**
 * Checked against the vendors' own pages on 2026-12-22.
 * Google responsive search ads: headline 30, description 90 (hard limits).
 * Meta publishes recommendations, not caps: headline about 27 before truncation, primary text about 125 to 150. `metaHeadline` is what we aim for;
 * `metaHeadlineMax` is only the point past which a headline is clearly too long and the variant is dropped.
 * TikTok: Meta's and Google's pages were readable, TikTok's specification page was not. 100 is the stricter of the figures found (a longer caption is never rejected for being short), so confirm it in TikTok Ads Manager.
 */
export const LIMITS = { googleHeadline: 30, googleDescription: 90, metaHeadline: 27, metaHeadlineMax: 40, metaPrimary: 125, tiktokCaption: 100 } as const;
