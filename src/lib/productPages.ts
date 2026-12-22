/**
 * Public product pages. Every statement here must match what the product does today (checked against src/lib/agents,
 * src/lib/studio, src/lib/crm and the sidebar in src/lib/appNav.ts on 2026-12-21). If a capability changes, change it here.
 * Not claimed anywhere: managing ad accounts, WhatsApp messaging by an agent, guaranteed rankings or AI-search citations.
 */
export interface Faq { q: string; a: string }
export interface ProductPage {
  path: string;
  /** Short name used in links and breadcrumbs. */
  name: string;
  /** Absolute <title>, 60 characters or fewer where possible. */
  title: string;
  description: string;
  eyebrow: string;
  h1: string;
  h1Accent: string;
  lead: string;
  /** A plain, quotable definition: what it is, who it is for, what it is not. Written for readers and for answer engines. */
  definition: string;
  pillar: 'Acquire customers' | 'Convert customers' | 'Increase visibility' | 'Overview';
  problems: string[];
  steps: string[];
  capabilities: { t: string; d: string }[];
  distinct: string;
  faqs: Faq[];
  related: string[];
  lastModified: string;
}

export const PRODUCT_PAGES: ProductPage[] = [
  {
    path: '/ai-agents',
    name: 'AI agents',
    title: 'AI Agents for Business | Discover RUNVAX AI Agents',
    description:
      'RUNVAX is a customer acquisition platform powered by specialised AI agents that find prospects, run campaigns, answer enquiries, follow up leads and build visibility.',
    eyebrow: 'RUNVAX AI agents',
    h1: 'AI Agents That Help',
    h1Accent: 'Your Business Grow.',
    lead:
      'RUNVAX brings together specialised AI agents that help businesses discover prospects, prepare marketing campaigns, improve online visibility, engage website visitors, manage customer relationships and convert enquiries into customers.',
    definition:
      'RUNVAX is an AI-powered customer acquisition platform for businesses, freelancers and agencies. It is not a general-purpose chatbot, a website builder or an advertising account manager. Each agent does one job in the path from stranger to paying customer, and the agents share one CRM so nothing is re-typed between steps.',
    pillar: 'Overview',
    problems: [
      'Finding the right businesses or buyers to approach takes hours of manual searching.',
      'Campaign copy, landing pages and tracking are built from scratch every time.',
      'Enquiries arrive out of hours and go cold before anyone replies.',
      'Leads sit in inboxes, spreadsheets and chat tools with no follow-up.',
      'A website with no fresh content is hard for search engines and AI assistants to find or describe.',
    ],
    steps: [
      'Acquire: the Prospecting Agent finds businesses to approach and Campaign Studio prepares the campaign, landing page and lead form.',
      'Convert: the AI Receptionist answers enquiries and books appointments; follow-ups and the CRM carry each lead to a decision.',
      'Increase visibility: the Visibility Agent publishes helpful, search-friendly articles on a schedule.',
      'The agents feed each other: visibility brings enquiries, the receptionist captures them, the CRM tracks them, follow-ups win them.',
    ],
    capabilities: [
      { t: 'Prospecting Agent', d: 'Finds businesses worth approaching, with contact details where available, and drafts the first message.' },
      { t: 'Campaign Studio', d: 'Turns a short brief into a campaign strategy, ad copy, a landing page and a lead capture form.' },
      { t: 'AI Receptionist', d: 'A chat agent for your website or Telegram that answers from your business information, qualifies and books.' },
      { t: 'Follow-up and conversion', d: 'AI follow-ups, email automations, tasks and a sales pipeline that keep every lead moving.' },
      { t: 'Visibility Agent', d: 'Writes and publishes articles about your business to your site, WordPress, RSS or a webhook.' },
      { t: 'CRM and unified inbox', d: 'Leads, contacts, conversations, appointments and reports in one workspace.' },
    ],
    distinct:
      'Generic chatbot tools answer questions. Generic marketing tools send messages. RUNVAX connects the whole acquisition path, from finding a prospect to booking the sale, in one workspace, and every agent works from your own business information.',
    faqs: [
      { q: 'What are AI agents for business?', a: 'AI agents are software workers that carry out a defined job, such as finding prospects, answering enquiries or publishing content, using your business information and rules. In RUNVAX each agent is built for one step of customer acquisition.' },
      { q: 'How do RUNVAX agents work together?', a: 'They share one workspace. Prospects and campaign leads, website enquiries and receptionist conversations all land in the CRM, where follow-ups and appointments are managed. The Visibility Agent brings in new visitors that the receptionist then engages.' },
      { q: 'Does RUNVAX run my Meta or Google ads?', a: 'No. Campaign Studio prepares the strategy, ad copy, creative ideas, landing page, tracking and lead form. You launch the ads on the advertising platform you prefer.' },
      { q: 'Who is RUNVAX for?', a: 'Businesses, freelancers and agencies that win customers through outreach, enquiries and search, including service businesses, consultants, agencies and B2B teams, in any country.' },
      { q: 'Can I start free?', a: 'Yes. You can create an account and try RUNVAX without paying. See the pricing page for what each plan includes.' },
    ],
    related: ['/ai-lead-generation', '/campaign-studio', '/ai-receptionist', '/ai-lead-follow-up', '/visibility-agent', '/ai-crm'],
    lastModified: '2026-12-21',
  },
  {
    path: '/ai-lead-generation',
    name: 'Prospecting Agent',
    title: 'AI Lead Generation & Business Prospecting | RUNVAX',
    description:
      'Find businesses to approach in any city or industry, see their contact details, save them to lead lists and start outreach with messages written for each prospect.',
    eyebrow: 'Prospecting Agent',
    h1: 'AI Lead Generation',
    h1Accent: 'and Business Prospecting',
    lead:
      'Search any business type in any city, review who is worth approaching, and start outreach with a first message already written for each prospect.',
    definition:
      'The RUNVAX Prospecting Agent is a business prospecting tool. You choose an industry and a location, and it returns real businesses with their listing details and, where available, contact information. It is built for finding businesses to sell to, not for buying consumer contact lists.',
    pillar: 'Acquire customers',
    problems: [
      'Hours go into searching maps, directories and websites by hand.',
      'It is unclear which businesses are worth contacting first.',
      'Contact details are scattered or missing.',
      'Every first message is written from scratch.',
    ],
    steps: [
      'Pick an industry and a location, in any supported city worldwide.',
      'Review the businesses returned, with ratings, website status and contact details where available.',
      'Save the ones you want to lead lists, or look up decision-maker and email details.',
      'Generate a personalised email, WhatsApp message or proposal, then send it from your own mailbox or move into a campaign.',
    ],
    capabilities: [
      { t: 'Business lead discovery', d: 'Search by industry and city to get local and regional businesses as prospects.' },
      { t: 'Opportunity scoring', d: 'See which businesses show a visible gap, such as no website or no booking route, so you approach the right ones first.' },
      { t: 'Contact discovery', d: 'Email and decision-maker lookup for the businesses you choose, where the information can be found.' },
      { t: 'Lead lists', d: 'Save prospects into lists, and export them to CSV, Excel or PDF.' },
      { t: 'Personalised outreach', d: 'Email, WhatsApp and proposal drafts written for each business, ready to review before you send.' },
      { t: 'Campaigns', d: 'Move a list into a multi-touch email campaign with follow-ups and reply tracking.' },
    ],
    distinct:
      'Enrichment tools such as Clay or Apollo work from a list you already have. RUNVAX builds the list from a business type and a place, then carries it through outreach and into the CRM.',
    faqs: [
      { q: 'What is AI lead generation?', a: 'AI lead generation uses software to find, rank and reach potential customers faster than manual research. In RUNVAX the Prospecting Agent finds businesses, scores the opportunity and drafts the first message for each.' },
      { q: 'Is RUNVAX a B2B lead generation tool?', a: 'Yes. It is designed for finding businesses to sell to. It is strongest for local and service businesses and for any team that approaches companies directly.' },
      { q: 'Does it find email addresses?', a: 'It looks for contact details for the businesses you select. Coverage varies by business, so some prospects will have a phone or website but no email.' },
      { q: 'Which countries and cities can I search?', a: 'Search is worldwide. RUNVAX is used across Africa, the UK, the USA, Canada and other markets.' },
      { q: 'Does it send messages without my approval?', a: 'No. Messages are drafted for you to review. Email is sent from your own connected mailbox.' },
    ],
    related: ['/ai-agents', '/campaign-studio', '/ai-crm', '/ai-for-client-acquisition', '/vs-clay'],
    lastModified: '2026-12-21',
  },
  {
    path: '/campaign-studio',
    name: 'Campaign Studio',
    title: 'AI Campaign Studio | Create Marketing Campaigns with RUNVAX',
    description:
      'Describe your offer and get a campaign strategy, ad copy, creative ideas, a landing page and a lead form, with tracking set up. You launch it on the ad platform you choose.',
    eyebrow: 'Campaign Studio',
    h1: 'Create Marketing Campaigns',
    h1Accent: 'with an AI Campaign Studio',
    lead:
      'Answer a few questions about your business, your offer and your goal. Campaign Studio prepares the strategy, the ad copy, the landing page and the lead capture, so a campaign is ready to launch in an afternoon.',
    definition:
      'RUNVAX Campaign Studio is an AI marketing campaign generator. It prepares campaign materials and lead capture infrastructure. It does not connect to or manage your Meta Ads, Google Ads, TikTok or LinkedIn accounts: you copy the prepared material into the platform you prefer and launch it there.',
    pillar: 'Acquire customers',
    problems: [
      'Starting a campaign from a blank page takes days.',
      'Ad copy has to be cut to each platform’s character limits.',
      'Ads need a landing page and a form that actually captures leads.',
      'Pixels and conversion tracking are fiddly to set up and easy to get wrong.',
    ],
    steps: [
      'Describe your business, offer, location, audience and goal, such as enquiries, appointments, sales or calls.',
      'Review the strategy: audience, pain points, value proposition, call to action and suggested channels.',
      'Take the ad copy, creative concepts, image prompts and video ideas, cut to each platform’s limits.',
      'Publish the campaign landing page with its lead form, add your tracking IDs, and send traffic to it from your ads.',
      'Watch enquiries and results as they arrive.',
    ],
    capabilities: [
      { t: 'Campaign strategy', d: 'Audience, pain points, value proposition, call to action and channel suggestions drawn from your brief.' },
      { t: 'Ad copy and creative ideas', d: 'Copy for Meta, Google Ads, TikTok and LinkedIn within each platform’s limits, plus creative, image and video concepts.' },
      { t: 'Campaign landing pages', d: 'A page for the campaign, branded as your business, with its own address.' },
      { t: 'Lead capture forms', d: 'A form on the landing page, or a form you add to your own website, so enquiries reach your CRM.' },
      { t: 'Tracking', d: 'Add Meta Pixel, Google Analytics 4, Google Ads and TikTok IDs so your ad platforms can see conversions.' },
      { t: 'Email campaign workflows', d: 'Multi-touch email sequences with follow-ups, sent from your own mailbox, with replies tracked.' },
    ],
    distinct:
      'Campaign Studio prepares campaigns; it does not run your ad accounts. That keeps your budget, billing and audience data in your hands while saving the slow part, which is the thinking, the writing and the page.',
    faqs: [
      { q: 'What is an AI marketing campaign generator?', a: 'It turns a short description of your business and goal into campaign materials: strategy, ad copy, creative ideas and a landing page. RUNVAX Campaign Studio does this and adds lead capture and tracking.' },
      { q: 'Does RUNVAX manage my Meta Ads or Google Ads account?', a: 'No. RUNVAX does not connect to your advertising accounts. It prepares the materials and the landing page, and you launch the ads yourself.' },
      { q: 'Will the landing page carry RUNVAX branding?', a: 'Campaign pages present your business, not RUNVAX, and are written for your offer.' },
      { q: 'Can I measure results?', a: 'Yes. Enquiries from your campaign pages and forms are recorded, and tracking IDs let your ad platforms see conversions.' },
      { q: 'Can I add the lead form to my own website?', a: 'Yes. A form-only option lets you place the lead capture on a site you already have.' },
    ],
    related: ['/ai-agents', '/ai-lead-generation', '/ai-receptionist', '/ai-crm'],
    lastModified: '2026-12-21',
  },
  {
    path: '/ai-receptionist',
    name: 'AI Receptionist',
    title: 'AI Receptionist for Businesses | RUNVAX',
    description:
      'An AI receptionist that answers customer questions from your own business information, qualifies enquiries, books appointments and hands over to your team.',
    eyebrow: 'AI Receptionist',
    h1: 'An AI Receptionist',
    h1Accent: 'for Your Business',
    lead:
      'Answer visitors the moment they ask, in your tone, from your own information. Qualify the enquiry, capture their details and book the appointment, then pass anything sensitive to a person.',
    definition:
      'The RUNVAX AI Receptionist is a customer service and lead-handling chat agent. It answers only from the business information you give it, such as your description, website, documents and FAQs. It runs as a chat widget on your website or as a Telegram bot, and every conversation is recorded in your CRM.',
    pillar: 'Convert customers',
    problems: [
      'Enquiries arrive in the evening or at weekends and are answered days later.',
      'The same questions are answered again and again.',
      'Interested people leave without ever giving their details.',
      'Booking a call or visit takes several messages back and forth.',
    ],
    steps: [
      'Describe your business and add your website, documents and FAQs as its knowledge.',
      'Choose what it does: answer questions, qualify, capture leads, book appointments.',
      'Add it to your website or connect a Telegram bot.',
      'Conversations, new leads and bookings appear in your CRM and inbox, and you are notified of warm leads.',
    ],
    capabilities: [
      { t: 'Knowledge-based answers', d: 'Answers from your own business information instead of guessing.' },
      { t: 'Lead qualification', d: 'Asks your qualifying questions one at a time and records the answers.' },
      { t: 'Lead capture', d: 'Collects name, email and phone and notifies you of every new lead.' },
      { t: 'Appointment booking', d: 'Offers real available times from your availability and services and books the visitor in.' },
      { t: 'Human handoff', d: 'Passes the conversation to your team when asked, or when your escalation rules apply.' },
      { t: 'Website and Telegram', d: 'Runs as a website chat widget or a Telegram bot.' },
    ],
    distinct:
      'A general chatbot talks about anything. The RUNVAX AI Receptionist is limited to your business, built to capture and qualify leads and to book appointments, and it writes into the same CRM your team already uses.',
    faqs: [
      { q: 'What is an AI receptionist?', a: 'An AI receptionist is a chat agent that handles first contact for a business: answering questions, collecting details and booking appointments, at any hour.' },
      { q: 'Does it replace my team?', a: 'It handles first contact and routine questions. People stay in charge of anything it cannot answer, and it hands over on request or by your rules.' },
      { q: 'Can it answer phone calls or WhatsApp?', a: 'Not today. It runs on website chat and Telegram.' },
      { q: 'Will it make things up?', a: 'It is set to answer from your supplied information. When it does not know, it says so and offers to pass the question to you.' },
      { q: 'Does it book into my calendar?', a: 'It books against the availability and services you set in the RUNVAX CRM, and appointments can sync with Google Calendar.' },
    ],
    related: ['/ai-agents', '/ai-lead-follow-up', '/ai-crm', '/visibility-agent'],
    lastModified: '2026-12-21',
  },
  {
    path: '/ai-lead-follow-up',
    name: 'Lead follow-up and conversion',
    title: 'AI Lead Follow-up & Conversion Agent | RUNVAX',
    description:
      'Automated lead follow-up that keeps every enquiry moving: AI-written follow-ups, email automations, tasks, reminders and a sales pipeline in one CRM.',
    eyebrow: 'Lead follow-up and conversion',
    h1: 'AI Lead Follow-up',
    h1Accent: 'That Converts Enquiries',
    lead:
      'Most leads are lost in the follow-up, not the first reply. RUNVAX keeps each enquiry moving with AI-written follow-ups, timed automations, tasks and a clear pipeline.',
    definition:
      'Lead follow-up and conversion in RUNVAX is a set of workflows inside the CRM. They draft follow-up messages, run email automations on triggers you choose, create tasks and reminders for your team, and move each lead through pipeline stages to won or lost. Messages follow your approval settings.',
    pillar: 'Convert customers',
    problems: [
      'A promising lead is forgotten after the first message.',
      'Follow-ups depend on someone remembering to send them.',
      'It is unclear which leads are warm and which have gone cold.',
      'Replies are spread across email, chat and notes.',
    ],
    steps: [
      'New leads arrive from campaigns, forms, the AI Receptionist and replies.',
      'AI follow-ups and email automations draft and send messages when the rules you set are met.',
      'Tasks and reminders prompt your team where a human touch is needed.',
      'Each lead moves through the sales pipeline until it is won or lost, with replies and activity on its record.',
    ],
    capabilities: [
      { t: 'AI follow-ups', d: 'Follow-up messages drafted from the context of each lead.' },
      { t: 'Email automations', d: 'Triggered sequences with opt-out handling, sent from your own mailbox.' },
      { t: 'Scheduled follow-ups', d: 'Opt-in follow-ups sent inside a send window you control, with bounces detected.' },
      { t: 'Lead qualification', d: 'Qualification answers from the AI Receptionist and forms are kept on the lead.' },
      { t: 'Tasks and reminders', d: 'Assign next steps to the team so no lead is left waiting.' },
      { t: 'Sales pipeline', d: 'Stages from first contact to won or lost, with reporting on where leads stall.' },
    ],
    distinct:
      'Follow-up lives in the same workspace as the conversation and the appointment, so the message references what was actually said and booked, instead of a generic drip.',
    faqs: [
      { q: 'What is automated lead follow-up?', a: 'It is sending timely, relevant follow-up messages to leads without someone doing it by hand each time, while keeping a person in control of what is sent.' },
      { q: 'Is there a product called the Conversion Agent?', a: 'RUNVAX does not sell a separate agent by that name. Follow-up and conversion are workflows in the CRM, working with the AI Receptionist and campaigns.' },
      { q: 'Will it message people who opted out?', a: 'No. Opt-outs are respected, and unsubscribe handling is part of the email automations.' },
      { q: 'Can I review messages before they go?', a: 'Yes. Drafts can be reviewed first, and automatic sending is something you choose to switch on.' },
      { q: 'Does it work for appointment-based businesses?', a: 'Yes. Appointments, reminders and rescheduling sit in the same CRM as the lead.' },
    ],
    related: ['/ai-agents', '/ai-receptionist', '/ai-crm', '/campaign-studio'],
    lastModified: '2026-12-21',
  },
  {
    path: '/visibility-agent',
    name: 'Visibility Agent',
    title: 'AI Visibility Agent | SEO and GEO Automation | RUNVAX',
    description:
      'The RUNVAX Visibility Agent writes helpful, search-friendly articles about your business on a schedule and publishes them to your site, WordPress or RSS, with your approval.',
    eyebrow: 'Visibility Agent',
    h1: 'AI Visibility Agent for',
    h1Accent: 'SEO and GEO',
    lead:
      'A website with fresh, useful content is easier for people, search engines and AI assistants to find and describe. The Visibility Agent keeps yours current without a content team.',
    definition:
      'The RUNVAX Visibility Agent is an AI content publishing agent. It researches topics you set, writes articles about your business and audience, and publishes them on a schedule. You can review each article first or let it publish. GEO, generative engine optimisation, means making your business clear and well described for AI answer engines as well as search engines.',
    pillar: 'Increase visibility',
    problems: [
      'Nobody has time to publish regularly.',
      'Generic AI articles do not sound like your business.',
      'Content sits in drafts and never reaches the website.',
      'It is unclear whether search and AI assistants can understand what you do.',
    ],
    steps: [
      'Describe your business, audience, tone, topics and keywords.',
      'Choose how often it writes and whether you approve each article or it publishes automatically.',
      'Pick where articles go: an embed on your site, WordPress, an RSS feed, a webhook or a hosted page.',
      'Review performance and adjust topics over time.',
    ],
    capabilities: [
      { t: 'Content generation', d: 'Articles in your tone, about your topics, for your audience, at the length you choose.' },
      { t: 'Scheduled publishing', d: 'Daily, weekly, fortnightly or monthly, with you in control of the rate.' },
      { t: 'Approval control', d: 'Review every article first, or switch to automatic publishing when you trust it.' },
      { t: 'Publishing destinations', d: 'Your website embed, WordPress, RSS, any webhook, or a hosted page.' },
      { t: 'Business knowledge', d: 'Works from your website and information, so articles are about your business.' },
      { t: 'SEO and GEO view', d: 'A performance area to follow what has been published.' },
    ],
    distinct:
      'This is not a one-off article writer. It is a recurring publishing agent with approval controls and destinations, built to keep a business visible. It does not guarantee rankings or citations by any search engine or AI assistant.',
    faqs: [
      { q: 'What is an AI visibility agent?', a: 'It is an AI agent that works on how visible your business is online, here by writing and publishing useful content on a schedule.' },
      { q: 'What is GEO?', a: 'Generative engine optimisation is the practice of making your business clear, accurate and well described so AI answer engines can represent it correctly. Good, consistent, published information helps; nothing guarantees a citation.' },
      { q: 'Will it improve my Google ranking?', a: 'Regular, helpful content supports search visibility over time. RUNVAX does not promise a particular ranking.' },
      { q: 'Can I approve articles before they go live?', a: 'Yes. Review is the default, and automatic publishing is optional.' },
      { q: 'Does it work with WordPress?', a: 'Yes. It can publish to WordPress as a draft or live post, and also to RSS, a webhook or a hosted page.' },
    ],
    related: ['/ai-agents', '/ai-receptionist', '/blog', '/ai-for-client-acquisition'],
    lastModified: '2026-12-21',
  },
  {
    path: '/ai-crm',
    name: 'AI-powered CRM',
    title: 'AI-Powered CRM for Managing Leads and Customers | RUNVAX',
    description:
      'A CRM that collects leads from campaigns, forms and the AI Receptionist, with a unified inbox, appointments, follow-ups, tasks and sales pipeline reporting.',
    eyebrow: 'RUNVAX CRM',
    h1: 'An AI-Powered CRM for',
    h1Accent: 'Leads and Customers',
    lead:
      'Every lead and conversation in one place. The CRM is where the RUNVAX agents meet: prospects, campaign enquiries, receptionist chats, appointments and follow-ups, all on one record.',
    definition:
      'The RUNVAX CRM is a customer relationship management workspace for small and growing businesses and agencies. Leads arrive from campaigns, forms and AI agents automatically, and AI helps with follow-up. It supports teams and multiple businesses under one login.',
    pillar: 'Convert customers',
    problems: [
      'Leads are split between spreadsheets, inboxes and chat tools.',
      'Nobody can see the full history of a customer.',
      'Appointments are managed in a different tool.',
      'Reporting means pulling numbers from several places.',
    ],
    steps: [
      'Leads and conversations arrive automatically from campaigns, forms and the AI Receptionist.',
      'Contacts and companies are kept on one record, with duplicates flagged.',
      'Appointments, tasks and follow-ups are scheduled against each lead.',
      'Pipeline and reports show what is converting.',
    ],
    capabilities: [
      { t: 'Leads, contacts and companies', d: 'One record per person and business, with duplicates flagged.' },
      { t: 'Unified inbox and conversations', d: 'Email replies and website or chat conversations together.' },
      { t: 'Appointments and calendar', d: 'Availability, services, staff, booking and Google Calendar sync.' },
      { t: 'Follow-ups and automations', d: 'AI follow-ups, email automations, tasks and reminders.' },
      { t: 'Sales pipeline', d: 'Configurable pipeline stages from new lead to won or lost.' },
      { t: 'Reports and teams', d: 'Reporting on leads and conversion, with team roles and workspaces.' },
    ],
    distinct:
      'RUNVAX CRM is built for customer acquisition rather than as a general ERP. It exists to capture leads from the other agents, keep them moving and show what converts.',
    faqs: [
      { q: 'What is an AI-powered CRM?', a: 'It is a CRM that uses AI to help with the work around leads, such as drafting follow-ups and capturing and qualifying enquiries, alongside the usual records, pipeline and reporting.' },
      { q: 'Is RUNVAX a CRM for small businesses?', a: 'Yes. It is designed for small and growing businesses and agencies that want leads and follow-up in one place without an enterprise system.' },
      { q: 'Do I have to use the other RUNVAX agents?', a: 'No. The CRM stands on its own, but it is most useful when campaigns, forms and the AI Receptionist feed it automatically.' },
      { q: 'Does it replace an ERP or accounting system?', a: 'No. RUNVAX is focused on customer acquisition and conversion, not accounting, inventory or operations.' },
      { q: 'Can my team use it?', a: 'Yes. Team members can be added with roles, and one login can work across more than one business workspace.' },
    ],
    related: ['/ai-agents', '/ai-receptionist', '/ai-lead-follow-up', '/ai-lead-generation'],
    lastModified: '2026-12-21',
  },
];

export const productByPath = (path: string): ProductPage => {
  const p = PRODUCT_PAGES.find((x) => x.path === path);
  if (!p) throw new Error(`No product page for ${path}`);
  return p;
};
