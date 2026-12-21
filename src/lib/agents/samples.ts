import type { TemplateId } from './templates';

/** Clickable starting points for the "Anything else it should know?" box. Each one is a complete, specific brief: what the business is, who it serves, and what the agent should do. */
const RECEPTIONIST = [
  "I'm a dental clinic in Lekki, Lagos. Answer patient questions about whitening, braces and check-ups, collect their name and phone number, and book appointments. Open Monday to Saturday, 9am to 6pm.",
  'We are a law firm handling property and business disputes. Greet visitors politely, ask what type of matter it is, collect contact details and book a first consultation. Never give legal advice.',
  'I run a hair and beauty salon. Answer questions about services and prices, check what day suits the customer and book them in. Send anything about complaints or refunds to our manager.',
  'We are a real estate agency. Ask whether the visitor wants to buy, rent or sell, their budget and preferred area, then collect their details and book a property viewing.',
  'We are a restaurant and events venue. Answer questions about the menu, opening hours and private bookings, and collect the date and number of guests for enquiries.',
  'We install solar panels for homes and small businesses. Understand what the visitor needs, explain our packages simply, and book a free site survey.',
];

const VISIBILITY = [
  'My website is https://yourbusiness.com. We are a dental clinic in Lekki, Lagos. Review it and publish two helpful articles a week so more patients find us on Google and ChatGPT.',
  'We are a logistics company in Lagos. Write articles for importers about customs clearance, delivery times and shipping costs, and show how we help.',
  'I run an accounting practice for small businesses. Publish practical articles on tax, payroll and bookkeeping that answer the questions my clients search for.',
  'We sell solar and inverter systems. Write guides that compare options, explain costs and answer what homeowners ask before buying, so we show up when they search.',
  'We are a digital marketing agency. Publish weekly articles on SEO, social media and lead generation aimed at small business owners.',
];

const BY_TEMPLATE: Partial<Record<TemplateId, string[]>> = {
  receptionist: RECEPTIONIST,
  visibility: VISIBILITY,
  sales: [
    'We sell payroll software to SMEs. Greet visitors, ask company size and current tool, answer pricing questions and book a demo with warm leads.',
    'We sell solar installations. Find out what the visitor needs, recommend the right package, handle cost objections and get them to book a survey.',
    'We are a recruitment agency. Ask employers what roles they need to fill, how soon, and book a call with a consultant.',
  ],
  qualify: [
    'We are a B2B software company. Ask visitors their company size, current tool, budget and timeline, collect their work email and send good leads to our CRM.',
    'We offer business loans. Ask the amount, purpose and how long they have been trading, then pass serious applicants to our team.',
  ],
  support: [
    'We run a software product for accountants. Answer how-to questions from our help docs, handle complaints politely, and pass billing or bug reports to our support team.',
    'We are an internet service provider. Help customers with slow speeds and outages, collect their account number, and escalate unresolved faults.',
  ],
  appointment: [
    'We are a physiotherapy clinic. Help people choose the right appointment type, book it through our booking page and tell them what to bring.',
    'We run a driving school. Explain our lesson packages, find a time that suits the learner and book their first lesson.',
  ],
};

const GENERIC = [...RECEPTIONIST.slice(0, 2), VISIBILITY[0], VISIBILITY[2]];

/** Sample briefs for a template, falling back to its own example plus a few general ones. */
export function samplePrompts(tpl: TemplateId | null, own?: string): string[] {
  const list = tpl ? (BY_TEMPLATE[tpl] ?? (own ? [own] : GENERIC)) : GENERIC;
  return list.slice(0, 6);
}
