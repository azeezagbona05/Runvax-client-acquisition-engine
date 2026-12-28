/** The sample businesses a visitor can choose for the guided tours. Every one tells the same story, so the screens stay the same. */
export interface Business {
  id: string; label: string; name: string; site: string; colour: string;
  headline: string; tagline: string;
  /** Phone tour: who they look for, then three sample results. */
  find: [string, string, string, string];
  /** Tour one: the receptionist. */
  about: string; role: string; ask: string; answer: string; choose: string; booked: string;
  /** Tour one: the Visibility Agent. Oldest first; the last one is the one being approved, `next` is still waiting. */
  posts: [string, string, string, string]; next: string;
  /** Tour two: the campaign. */
  service: string; prompt: string; offer: string; offerText: string; form: string; slug: string; oldPage: string;
  otherServices: [string, string, string]; subject: string; first: string; second: string; reply: string; price: string;
}

export const BUSINESSES: Business[] = [
  {
    id: 'property', label: 'Real estate', name: 'Sample Homes', site: 'samplehomes.com', colour: '#0f766e',
    find: ['Tech companies', 'Sample Software', 'Sample Studio', 'Sample Systems'],
    headline: 'Find a home you will love', tagline: 'Homes to rent and buy across the city.',
    about: 'We are a real estate agency with homes to rent and buy. Answer questions and book viewings.', role: 'Welcome buyers and tenants, answer from our own information, and book viewings.',
    ask: 'Is the 2-bedroom flat still available? Can I see it on Friday?', answer: 'Yes, it is. I can offer a viewing on Friday at 10:00 or 14:30.', choose: '10:00 please. I’m Ada.', booked: 'Viewing booked',
    posts: ['Renting for the first time? What to prepare', 'How to choose the right area for your family', 'Questions to ask before you pay a deposit', 'What to check when you view a flat'], next: 'Five signs a home is priced fairly',
    service: 'Home viewing', prompt: 'Promote our new 2-bedroom flats to young families. I want viewing requests.', offer: 'Your new 2-bedroom flat is ready', offerText: 'Bright, secure and close to good schools. See it this week.', form: 'Book a viewing', slug: 'new-flats', oldPage: 'Free property valuation',
    otherServices: ['2-bedroom flat', 'Property to sell', 'Office space'], subject: 'Your viewing, Ben', first: 'Hi Ben, thanks for asking about the flats. Friday 10:00 is free…', second: 'Hi Ben, would you still like to see the flat?', reply: 'Yes please, Friday works.', price: '₦900,000',
  },
  {
    id: 'services', label: 'Home services', name: 'Sample Cleaning Co', site: 'samplecleaning.com', colour: '#0369a1',
    find: ['Hotels', 'Sample Hotel', 'Sample Suites', 'Sample Lodge'],
    headline: 'Come home to a clean house', tagline: 'Trusted cleaners for homes and offices.',
    about: 'We clean homes and offices, Monday to Saturday. Answer questions and book cleaning visits.', role: 'Welcome customers, answer from our own information, and book cleaning visits.',
    ask: 'Do you do deep cleaning? Can someone come on Friday?', answer: 'Yes, for homes of any size. I have Friday at 10:00 or 14:30.', choose: '10:00 please. I’m Ada.', booked: 'Cleaning visit booked',
    posts: ['How often should you deep clean your home?', 'Moving out? A room-by-room cleaning list', 'How to choose a cleaner you can trust', 'Getting stains out of a fabric sofa'], next: 'Preparing your office for a busy season',
    service: 'Deep cleaning', prompt: 'Promote our deep cleaning to busy families in the city. I want booking requests.', offer: 'A spotless home by the weekend', offerText: 'Deep cleaning by a trained team. We bring everything.', form: 'Book a clean', slug: 'deep-cleaning', oldPage: 'Office cleaning offer',
    otherServices: ['Office cleaning', 'Sofa cleaning', 'Moving-out clean'], subject: 'Your deep clean, Ben', first: 'Hi Ben, thanks for asking about deep cleaning. Friday 10:00 is free…', second: 'Hi Ben, would you still like the Friday visit?', reply: 'Yes please, book me in.', price: '₦85,000',
  },
  {
    id: 'training', label: 'Training & schools', name: 'Sample Skills Academy', site: 'sampleacademy.com', colour: '#b45309',
    find: ['Accounting firms', 'Sample & Partners', 'Sample Audit', 'Sample Tax Advisers'],
    headline: 'Learn a skill that pays', tagline: 'Practical courses, online and in class.',
    about: 'We teach digital skills online and in class. Answer questions and book course advice calls.', role: 'Welcome students, answer from our own information, and book advice calls.',
    ask: 'Is the data course good for beginners? Can I speak to someone?', answer: 'Yes, no experience needed. An adviser is free on Friday at 10:00 or 14:30.', choose: '10:00 please. I’m Ada.', booked: 'Advice call booked',
    posts: ['Which digital skill should you learn first?', 'Online or in class: which suits you?', 'How to study while working full time', 'What to put in your first portfolio'], next: 'How to prepare for your first interview',
    service: 'Data course', prompt: 'Promote our weekend data course to working adults. I want enquiries for the next class.', offer: 'Learn data skills at the weekend', offerText: 'Twelve weeks, small classes, real projects. No experience needed.', form: 'Ask about the course', slug: 'data-course', oldPage: 'Open day',
    otherServices: ['Design course', 'Coding course', 'Team training'], subject: 'The data course, Ben', first: 'Hi Ben, thanks for asking about the course. An adviser is free on Friday at 10:00…', second: 'Hi Ben, would you still like a place in the next class?', reply: 'Yes please, save me a place.', price: '₦180,000',
  },
  {
    id: 'professional', label: 'Professional services', name: 'Sample Advisory', site: 'sampleadvisory.com', colour: '#1d4ed8',
    find: ['Restaurants', 'Sample Kitchen', 'Sample Grill', 'Sample Bakery'],
    headline: 'Accounts you can rely on', tagline: 'Bookkeeping, tax and advice for growing companies.',
    about: 'We do bookkeeping and tax for small companies. Answer questions and book consultations.', role: 'Welcome business owners, answer from our own information, and book consultations.',
    ask: 'Do you handle payroll for small teams? Can we talk on Friday?', answer: 'Yes, we do. I can book a consultation on Friday at 10:00 or 14:30.', choose: '10:00 please. I’m Ada.', booked: 'Consultation booked',
    posts: ['Records every small company should keep', 'When is it time to hire an accountant?', 'Bookkeeping mistakes that cost money', 'How to get ready for the tax deadline'], next: 'Understanding your profit and loss report',
    service: 'Bookkeeping', prompt: 'Promote our monthly bookkeeping to small company owners. I want consultation requests.', offer: 'Your books done every month', offerText: 'Clear records and reports, so you can run the business.', form: 'Book a consultation', slug: 'bookkeeping', oldPage: 'Tax health check',
    otherServices: ['Payroll', 'Tax return', 'Business advice'], subject: 'Your bookkeeping, Ben', first: 'Hi Ben, thanks for getting in touch. I have Friday at 10:00 for a consultation…', second: 'Hi Ben, would you still like to talk about your books?', reply: 'Yes please, let’s talk on Friday.', price: '₦350,000',
  },
  {
    id: 'clinic', label: 'Health & clinics', name: 'Sample Clinic', site: 'sampleclinic.com', colour: '#0e7490',
    find: ['Construction companies', 'Sample Builders', 'Sample Projects', 'Sample Contractors'],
    headline: 'Care for the whole family', tagline: 'Friendly doctors, six days a week.',
    about: 'We are a family clinic, open Monday to Saturday. Answer patients’ questions and book visits.', role: 'Welcome patients, answer from the clinic’s own information, and book visits.',
    ask: 'Do you do health checks? Can I come on Friday?', answer: 'Yes, a check takes about 40 minutes. Friday at 10:00 or 14:30?', choose: '10:00 please. I’m Ada.', booked: 'Visit booked',
    posts: ['How often should you have a health check?', 'What to bring to your first visit', 'Questions to ask your doctor', 'What happens during a health check'], next: 'Simple habits for a healthier week',
    service: 'Health check', prompt: 'Promote our full health check to adults over 30. I want appointment requests.', offer: 'Know your health in one visit', offerText: 'A full check with a doctor who explains the results. About 40 minutes.', form: 'Book your visit', slug: 'health-check', oldPage: 'Family care week',
    otherServices: ['Eye test', 'Child check-up', 'Doctor visit'], subject: 'Your health check, Ben', first: 'Hi Ben, thanks for asking about a health check. Friday 10:00 is free…', second: 'Hi Ben, would you still like the Friday visit?', reply: 'Yes please, book me in.', price: '₦45,000',
  },
];
