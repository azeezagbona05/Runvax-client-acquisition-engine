/** Pure helpers for "Discover with Snov": the industry list, grouping people by company, and picking who to reveal. */
import { titleRank } from '@/lib/decisionMaker';
import type { DbProspect, ManagementLevel } from '@/lib/snov';

/** Industry names Snov.io accepts (checked against its API). It has no "dental"; "Medical Practice" is the nearest. */
export const SNOV_INDUSTRIES = [
  // Health
  'Medical Practice', 'Hospital & Health Care', 'Health, Wellness & Fitness', 'Mental Health Care', 'Alternative Medicine', 'Pharmaceuticals',
  'Medical Device', 'Biotechnology', 'Veterinary',
  // Professional and financial services
  'Law Practice', 'Legal Services', 'Accounting', 'Financial Services', 'Banking', 'Insurance', 'Capital Markets', 'Investment Management',
  'Venture Capital & Private Equity', 'Management Consulting', 'Human Resources', 'Staffing & Recruiting', 'Outsourcing/Offshoring',
  'Executive Office', 'Professional Training & Coaching', 'Market Research', 'Research', 'Security & Investigations', 'Public Safety',
  // Real estate, building and engineering
  'Real Estate', 'Commercial Real Estate', 'Construction', 'Civil Engineering', 'Building Materials', 'Architecture & Planning',
  'Mechanical Or Industrial Engineering', 'Facilities Services', 'Glass, Ceramics & Concrete',
  // Manufacturing (Snov has no single "Manufacturing" industry: these are its manufacturing categories)
  'Machinery', 'Industrial Automation', 'Electrical & Electronic Manufacturing', 'Electrical Equipment Manufacturing', 'Computer Hardware',
  'Consumer Electronics', 'Semiconductors', 'Chemicals', 'Plastics', 'Packaging & Containers', 'Paper & Forest Products', 'Textiles',
  'Consumer Goods', 'Furniture', 'Printing', 'Shipbuilding', 'Defense & Space', 'Aviation & Aerospace', 'Automotive',
  // Energy, mining and utilities
  'Oil & Energy', 'Oil, Gas, and Mining', 'Mining & Metals', 'Utilities', 'Renewables & Environment', 'Environmental Services',
  // Agriculture and food
  'Farming', 'Ranching', 'Fishery', 'Dairy', 'Food Production', 'Food & Beverages', 'Wine & Spirits', 'Tobacco',
  // Trade, transport and logistics
  'Wholesale', 'Import & Export', 'Retail', 'Logistics & Supply Chain', 'Warehousing', 'Transportation/Trucking/Railroad', 'Maritime', 'Airlines/Aviation',
  // Technology, media and marketing
  'Information Technology & Services', 'Computer Software', 'Internet', 'Telecommunications', 'Marketing & Advertising', 'Public Relations & Communications',
  'Graphic Design', 'Design', 'Photography', 'Online Media', 'Broadcast Media', 'Publishing', 'Newspapers', 'Animation', 'Music', 'Performing Arts', 'Fine Art',
  // Hospitality, consumer and leisure
  'Restaurants', 'Hospitality', 'Events Services', 'Entertainment', 'Gambling & Casinos', 'Sports', 'Apparel & Fashion', 'Cosmetics', 'Consumer Services',
  'Individual & Family Services',
  // Education, public and community
  'Education Management', 'Primary/Secondary Education', 'Higher Education', 'E-learning', 'Libraries', 'Government Administration',
  'Religious Institutions', 'Civic & Social Organization', 'Non-Profit Organization Management',
] as const;

export const LEVELS: Array<{ id: ManagementLevel; label: string }> = [
  { id: 'c_level', label: 'C-level (CEO, founder…)' },
  { id: 'vp_level', label: 'VP' },
  { id: 'director_level', label: 'Director' },
  { id: 'manager_level', label: 'Manager' },
];

export const COMPANY_SIZES = ['Self', '1-10', '11-50', '51-200', '201-500', '501-1000', '1001-5000'] as const;

export interface CompanyGroup {
  key: string;
  company: DbProspect['company'];
  people: DbProspect[];
}

/** People grouped by company, in the order the companies first appear; the likeliest decision-maker comes first in each. */
export function groupByCompany(prospects: DbProspect[]): CompanyGroup[] {
  const map = new Map<string, CompanyGroup>();
  for (const p of prospects) {
    const key = (p.company.domain || p.company.name).toLowerCase();
    if (!key) continue;
    const g = map.get(key) ?? { key, company: p.company, people: [] };
    g.people.push(p);
    map.set(key, g);
  }
  const rank = (t: string) => { const r = titleRank(t); return r < 0 ? 99 : r; };
  return Array.from(map.values()).map((g) => ({ ...g, people: [...g.people].sort((a, b) => rank(a.jobTitle) - rank(b.jobTitle)) }));
}

/** The reveal links of the top `perCompany` people at every company: the cheap way to reach decision-makers. */
export function autoPick(groups: CompanyGroup[], perCompany = 3): Set<string> {
  const out = new Set<string>();
  for (const g of groups) g.people.slice(0, perCompany).forEach((p) => out.add(p.revealUrl));
  return out;
}

/** A person's name as Snov shows it before the reveal ("Ada Ok***"). */
export const maskedName = (p: Pick<DbProspect, 'firstName' | 'lastName'>) => `${p.firstName} ${p.lastName}`.trim();

/** Short key for a reveal link (the hash at the end). */
export const revealKey = (url: string) => url.split('/').pop() ?? url;
