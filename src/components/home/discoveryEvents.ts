/**
 * The public site talks to the discovery workspace through two window events, so the
 * server-rendered sections stay independent of the workspace's state.
 */
export const PREFILL_EVENT = 'rvx:discover-prefill';
export const FOCUS_EVENT = 'rvx:discover-focus';

export interface DiscoveryPrefill {
  /** One of the workspace's categories (the form ignores anything else). */
  industry?: string;
  /** Two-letter country code. */
  country?: string;
  location?: string;
}

/** Fill the workspace with an example search. The visitor still presses the button. */
export function prefillDiscovery(p: DiscoveryPrefill) {
  window.dispatchEvent(new CustomEvent<DiscoveryPrefill>(PREFILL_EVENT, { detail: p }));
}

/** Scroll to the workspace and put the cursor in the first field. */
export function focusDiscovery() {
  document.getElementById('discover')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  window.dispatchEvent(new Event(FOCUS_EVENT));
}

/** Example searches shown in the hero. They are searches to try, not results. */
export const EXAMPLE_SEARCHES: Array<Required<DiscoveryPrefill> & { label: string; lng: number; lat: number }> = [
  { label: 'Dental clinics in Lagos',     industry: 'Dental Clinics',          country: 'NG', location: 'Lagos',        lng: 3.38,   lat: 6.52 },
  { label: 'Law firms in London',         industry: 'Law Firms',               country: 'GB', location: 'London',       lng: -0.13,  lat: 51.5 },
  { label: 'Real estate in Nairobi',      industry: 'Real Estate Agencies',    country: 'KE', location: 'Nairobi',      lng: 36.82,  lat: -1.29 },
  { label: 'Hotels in Accra',             industry: 'Hotels & Guesthouses',    country: 'GH', location: 'Accra',        lng: -0.19,  lat: 5.6 },
  { label: 'Gyms in Toronto',             industry: 'Gyms & Fitness Centers',  country: 'CA', location: 'Toronto',      lng: -79.4,  lat: 43.7 },
];
