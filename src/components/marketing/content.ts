/**
 * All words on the public home page. Every claim must match the product: check src/lib/productPages.ts,
 * src/lib/agents (templates, skills) and src/lib/workforce.ts before changing one. Not claimed anywhere:
 * managing ad accounts, WhatsApp or phone agents, guaranteed rankings, or a product called "Conversion Agent".
 */
export const SIGNUP = '/auth/signup';
export const SIGNIN = '/auth/signin';

export const NAV = [
  {
    id: 'platform', label: 'Platform', items: [
      { href: '#acquire', label: 'Acquire customers', note: 'Prospects, campaigns and lead capture' },
      { href: '#convert', label: 'Convert customers', note: 'Receptionist, CRM and follow-ups' },
      { href: '#visibility', label: 'Increase visibility', note: 'Content, SEO and GEO' },
      { href: '#agents', label: 'AI employees tour', note: 'Watch one being set up' },
      { href: '#tour', label: 'Campaign tour', note: 'From one sentence to a customer' },
      { href: '/find', label: 'Try prospect search', note: 'Search businesses by industry and place' },
    ],
  },
  {
    id: 'agents', label: 'AI Agents', items: [
      { href: '#agents', label: 'Meet the agents', note: 'Set up from one sentence' },
      { href: '/ai-agents', label: 'AI agents overview', note: 'How they work together' },
      { href: '/ai-receptionist', label: 'AI Receptionist', note: 'Answers, qualifies and books' },
      { href: '/visibility-agent', label: 'Visibility Agent', note: 'Reviews your site and publishes' },
    ],
  },
  {
    id: 'solutions', label: 'Solutions', items: [
      { href: '#businesses', label: 'By type of business', note: 'Practical examples' },
      { href: '#consultants', label: 'Consultants & agencies', note: 'Build AI solutions for clients' },
      { href: '/for-web-developers', label: 'Web developers', note: 'Find businesses that need a better site' },
      { href: '/for-ai-agent-builders', label: 'AI & automation builders', note: 'Find businesses ready for AI' },
    ],
  },
  { id: 'pricing', label: 'Pricing', href: '#pricing' },
  {
    id: 'resources', label: 'Resources', items: [
      { href: '/blog', label: 'Blog & guides', note: 'Playbooks for winning customers' },
      { href: '#faq', label: 'FAQ', note: 'Plans, agents and setup' },
      { href: '/vs-apollo', label: 'RUNVAX vs Apollo', note: 'How the approach differs' },
      { href: '/vs-clay', label: 'RUNVAX vs Clay', note: 'Building a list vs enriching one' },
    ],
  },
] as const;

export type PillarId = 'acquire' | 'convert' | 'visibility';
export const PILLARS: Array<{ id: PillarId; kicker: string; title: string; promise: string; items: Array<{ name: string; does: string }>; link: { href: string; label: string } }> = [
  {
    id: 'acquire', kicker: 'Acquire customers', title: 'Find the right people, then reach them.',
    promise: 'Start from a business type and a place. Finish with a campaign that is ready to run.',
    items: [
      { name: 'AI Prospect Discovery', does: 'Real businesses by industry and location' },
      { name: 'Lead Lists', does: 'Save, organise and export who matters' },
      { name: 'AI Campaign Studio', does: 'Strategy, ad copy, landing page and lead form' },
      { name: 'Email Campaigns', does: 'Sequences from your own mailbox, replies tracked' },
      { name: 'Marketing Automation', does: 'Describe the goal; the workflow is drafted for you' },
    ],
    link: { href: '/ai-lead-generation', label: 'How prospecting works' },
  },
  {
    id: 'convert', kicker: 'Convert customers', title: 'Answer fast. Follow up every time.',
    promise: 'Every enquiry lands on one record, with someone, or something, on the next step.',
    items: [
      { name: 'AI Receptionist', does: 'Answers from your business information' },
      { name: 'Follow-up & Reply Agents', does: 'Chase quiet leads, stop when they reply' },
      { name: 'CRM & Sales Pipeline', does: 'Contacts, companies, deals and reports' },
      { name: 'Inbox & Conversations', does: 'Email replies and chats together' },
      { name: 'Appointments', does: 'Services, availability, booking, calendar sync' },
    ],
    link: { href: '/ai-lead-follow-up', label: 'How follow-up works' },
  },
  {
    id: 'visibility', kicker: 'Increase visibility', title: 'Be easy to find, and easy to describe.',
    promise: 'Search engines and AI assistants can only recommend what they can understand.',
    items: [
      { name: 'Visibility Agent', does: 'Reviews your website and says what to fix' },
      { name: 'AI SEO', does: 'Search-friendly pages about what you actually do' },
      { name: 'GEO', does: 'Clear facts that AI answer engines can read' },
      { name: 'AI Content Generation', does: 'Articles in your tone, on your topics' },
      { name: 'Automated Publishing', does: 'WordPress, website embed, RSS or webhook' },
    ],
    link: { href: '/visibility-agent', label: 'How visibility works' },
  },
];

export interface Shot { src: string; w: number; h: number; alt: string }

export const HERO_SHOT: Shot = { src: '/marketing/workforce-overview.webp', w: 1440, h: 900, alt: 'RUNVAX Workforce Overview: AI employees, leads captured, conversations and articles waiting for approval' };

export const JOURNEY = [
  { verb: 'Discover', title: 'Discover potential customers', text: 'Prospect Discovery builds the list from an industry and a place.', feeds: 'Saved prospects' },
  { verb: 'Campaign', title: 'Build and launch campaigns', text: 'Campaign Studio writes the emails, ad copy and landing page.', feeds: 'Traffic and replies' },
  { verb: 'Capture', title: 'Capture enquiries', text: 'Forms and the AI Receptionist collect who is interested.', feeds: 'Leads in the CRM' },
  { verb: 'Qualify', title: 'Engage and qualify', text: 'Qualifying questions and follow-ups sort the warm from the cold.', feeds: 'Qualified opportunities' },
  { verb: 'Convert', title: 'Convert to sales', text: 'Appointments, tasks and the pipeline carry each deal to a decision.', feeds: 'Customers' },
  { verb: 'Grow', title: 'Grow online visibility', text: 'The Visibility Agent publishes, so more people find you and the loop starts again.', feeds: 'New visitors' },
];

export const AUDIENCES = [
  { id: 'smb', who: 'Small and medium businesses', example: 'A dental clinic lets the receptionist answer evening questions about whitening and book the visit, then publishes one patient guide a week.', uses: ['Receptionist', 'Appointments', 'Visibility'] },
  { id: 'agency', who: 'Marketing agencies', example: 'An agency searches for restaurants with no website in a city, saves them to a list and sends a short sequence offering one.', uses: ['Discovery', 'Lead Lists', 'Campaigns'] },
  { id: 'sales', who: 'Sales teams', example: 'A logistics supplier targets manufacturers in an industrial area, assigns replies to reps and watches the pipeline by stage.', uses: ['Discovery', 'Inbox', 'Pipeline'] },
  { id: 'founder', who: 'Entrepreneurs', example: 'A new payroll product finds 50 nearby firms, writes the first emails from one sentence and books demos from the replies.', uses: ['Discovery', 'Campaign by chat', 'Booking'] },
  { id: 'pro', who: 'Professional services', example: 'A law firm qualifies website visitors with its own questions, so a lawyer only picks up enquiries worth a call.', uses: ['Qualification', 'Human handoff', 'CRM'] },
  { id: 'enterprise', who: 'Growing companies', example: 'A group with several businesses runs each in its own workspace, with team roles and separate records.', uses: ['Workspaces', 'Team roles', 'Reports'] },
];

export const CONSULTANT_STEPS = [
  { t: 'Find businesses that need AI', d: 'Search an industry and city and see who has no website, no booking route or slow follow-up.' },
  { t: 'Show them the opportunity', d: 'Draft a personalised message or proposal from what you can see about each business.' },
  { t: 'Build and deploy their agent', d: 'Set up a receptionist on their website or Telegram, from their own information.' },
  { t: 'Run their acquisition', d: 'Campaigns, leads and follow-ups for each client, in one place.' },
  { t: 'Deliver the service, and charge for it', d: 'Implementation and management are your offer. RUNVAX is the tooling underneath.' },
];

export const FAQS = [
  { q: 'What is RUNVAX?', a: 'RUNVAX is an AI-powered platform for acquiring customers, converting enquiries and improving business visibility. It brings prospect search, campaigns, AI agents, a CRM and content publishing into one workspace.' },
  { q: 'What can the AI agents actually do?', a: 'Chat agents answer enquiries from your business information, qualify people, capture leads, share booking times and hand over to you. The Visibility Agent reviews your website, writes articles and publishes them. Campaign agents plan, write, send, follow up and read replies.' },
  { q: 'Do the agents send or publish without my approval?', a: 'Only if you choose to. Campaigns run when you start them, and articles wait for approval by default. Automatic follow-ups and publishing are switches you turn on.' },
  { q: 'Which channels and integrations are supported?', a: 'Website chat and Telegram for chat agents. Email from your own mailbox. Google Calendar sync for appointments. WordPress, website embed, RSS and webhooks for publishing and for sending leads to other tools.' },
  { q: 'Does RUNVAX run my Meta or Google ads?', a: 'No. Campaign Studio prepares the strategy, ad copy, landing page, lead form and tracking. You launch the ads in your own ad account.' },
  { q: 'How do I get started?', a: 'Create an account, verify your email and tell RUNVAX about your business. You can run your first prospect search straight away, then add an agent or a campaign when you are ready.' },
  { q: 'How are subscriptions billed?', a: 'You can start free with no card. Paid plans are priced and charged in Nigerian naira through Paystack. Where a US dollar figure is shown, it is an estimate for reference only.' },
  { q: 'Does it work outside Nigeria?', a: 'Yes. Prospect search works worldwide and the platform is used in English across Africa, the UK, North America and other markets.' },
];
