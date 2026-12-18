import Link from 'next/link';
import Image from 'next/image';
import {
  Building2, MapPin, Phone, Globe, Star, Gauge, UserRound, MailCheck, Check, Radar, Send, Bot, Newspaper, Briefcase,
  ShieldCheck, SlidersHorizontal, Globe2, ArrowRight, Sparkles,
} from 'lucide-react';
import StoryMotion from './StoryMotion';
import ProductShowcase from './ProductShowcase';
import CloseNetwork from './CloseNetwork';
import { SHOTS, type ShotId } from './shots';
import { CAREER_AGENT_ENABLED } from '@/lib/careerFlag';
import './home.css';

/** A real product screenshot in a window frame. */
export function Shot({ id, priority = false }: { id: ShotId; priority?: boolean }) {
  const s = SHOTS[id];
  return (
    <div className="rvx-frame">
      <div className="rvx-frame-bar">
        <span className="rvx-frame-dots"><i /><i /><i /></span>
        <span className="rvx-mono">{s.path}</span>
      </div>
      <Image src={s.src} alt={s.alt} width={s.w} height={s.h} sizes="(min-width: 1000px) 640px, 100vw" priority={priority} />
    </div>
  );
}

const PILLARS = [
  { n: '01', icon: Radar, t: 'Acquire customers', tag: 'Revenue acquisition', d: 'Discover potential customers, identify decision-makers, enrich contact details, build prospect lists and launch automated campaigns.', href: '#discover-stage' },
  { n: '02', icon: Bot, t: 'Convert customers', tag: 'Sales conversion', d: 'Respond to enquiries, manage conversations, qualify leads, book appointments and follow up so more opportunities close.', href: '#convert' },
  { n: '03', icon: Newspaper, t: 'Increase visibility', tag: 'Market visibility', d: 'Improve your online presence with search and AI-search visibility, AI-written content and publishing.', href: '#agent-visibility' },
];

const ANATOMY = [
  { icon: Building2, t: 'Business and category', d: 'The name and what they do, straight from the listing.' },
  { icon: MapPin, t: 'Address and area', d: 'Where they are, with the neighbourhood tier where we know it.' },
  { icon: Phone, t: 'Phone number', d: 'When the business lists one publicly.' },
  { icon: Globe, t: 'Website, or none', d: 'Their site, a social page only, or no website at all.' },
  { icon: Star, t: 'Rating and reviews', d: 'How customers rate them and how many reviews they have.' },
  { icon: Gauge, t: 'Website speed', d: 'A Google PageSpeed score once the site has been checked.' },
  { icon: UserRound, t: 'Decision-maker', d: 'The owner or manager, when their name is publicly listed.' },
  { icon: MailCheck, t: 'Verified email', d: 'Published addresses, verified before anything is sent.' },
];

const CHAPTERS: Array<{ id: string; n: string; title: string; body: string; feats: Array<[string, string]>; modules: string[]; shot: ShotId }> = [
  {
    id: 'discover-stage', n: '01', title: 'Discover businesses that match what you sell.',
    body: 'Choose a kind of business and a place, from a neighbourhood in Lagos to a whole country. RUNVAX searches live business listings and ranks what it finds by opportunity.',
    feats: [['Any country', 'Search 249 countries and territories, with neighbourhood-level areas in key African markets.'], ['Ranked by opportunity', 'Missing websites, slow sites, few reviews and AI fit bring the best prospects to the top.'], ['Keep going', 'Load more from nearby areas until you reach the number you need.']],
    modules: ['Find Prospects', 'Discover by industry'], shot: 'discover',
  },
  {
    id: 'identify', n: '02', title: 'Identify who runs the business.',
    body: 'A business is not a contact. RUNVAX looks for the owner or manager where they are publicly listed and for a published email, then verifies the address before you use it.',
    feats: [['Decision-makers', 'Names and roles from public sources, matched to your industry’s usual titles.'], ['Verified emails', 'Published addresses only, checked before they are added to a campaign.'], ['Nothing invented', 'If a detail isn’t public, RUNVAX says so instead of guessing.']],
    modules: ['Find contacts', 'Verify emails'], shot: 'identify',
  },
  {
    id: 'organize', n: '03', title: 'Organize prospects into lead lists.',
    body: 'Save the businesses worth pursuing, bring in your own lists, and keep everything clean and ready for outreach.',
    feats: [['Lead lists', 'Group prospects by market, offer or campaign.'], ['Import', 'Upload a CSV; duplicates and invalid addresses are left out.'], ['Export', 'Download results as CSV, Excel or PDF whenever you need them.']],
    modules: ['Lead Lists', 'Import leads'], shot: 'organize',
  },
  {
    id: 'engage', n: '04', title: 'Engage with campaigns that write themselves.',
    body: 'Describe your goal in plain words. The AI Campaign Builder plans a five-touch email sequence, writes a personalised first email for each lead, and you review before anything goes out.',
    feats: [['Automation Builder', 'From a sentence to a planned sequence: Day 1, 3, 6, 9 and 14.'], ['Personalised by lead', 'Each first email is written from what RUNVAX found about that business.'], ['You stay in control', 'Sending windows, daily limits, opt-in follow-ups and bounce detection.']],
    modules: ['Campaigns', 'Automation Builder', 'Templates', 'Email Activity'], shot: 'engage',
  },
  {
    id: 'convert', n: '05', title: 'Convert replies into customers.',
    body: 'Replies land in one inbox, sorted by intent. Interested prospects move through your pipeline, from first contact to booked demo, proposal and customer.',
    feats: [['Inbox & Opportunities', 'Replies sorted for you: interested, meeting request, question, objection, not interested, out of office.'], ['Follow-ups stop themselves', 'When someone replies or opts out, their sequence stops.'], ['Seven-stage pipeline', 'Identified, contacted, engaged, interested, demo booked, proposal sent, customer.']],
    modules: ['Inbox & Opportunities', 'Pipeline'], shot: 'convert',
  },
];

const AGENTS = [
  {
    id: 'agent-discovery', icon: Radar, name: 'AI Prospect Discovery', role: 'Finds who to approach',
    body: 'Searches live business listings by category and place, scores each business for opportunity and fit, and looks for the people who run them.',
    points: ['Ranks prospects by website, reviews and AI fit', 'Finds publicly listed decision-makers', 'Verifies emails before you use them'],
    where: 'Find Prospects',
  },
  {
    id: 'agent-campaigns', icon: Send, name: 'AI Campaign Builder', role: 'Plans and writes the outreach',
    body: 'Turns a goal you type into a five-touch sequence and writes a personalised first email for every lead, from what was found about them.',
    points: ['Plain-English goal to full sequence', 'Personal first email per lead', 'Reviewed by you before sending'],
    where: 'Automation Builder',
  },
  {
    id: 'agent-receptionist', icon: Bot, name: 'AI Receptionist', role: 'Answers and qualifies inbound',
    body: 'A chat agent that knows your business. It answers visitors, asks your qualifying questions, captures contact details and books appointments.',
    points: ['Website chat widget or Telegram', 'Tells you about every warm lead', 'Always says it is an AI'],
    where: 'AI Agents',
  },
  {
    id: 'agent-visibility', icon: Newspaper, name: 'AI Visibility Agent', role: 'Gets you found',
    body: 'Reviews your website for Google and AI search, then writes helpful articles on a schedule. You approve them, or let it publish to your site, WordPress or RSS.',
    points: ['Site review for search and AI answers', 'Scheduled, on-topic articles', 'Approve first, or publish automatically'],
    where: 'AI Agents',
  },
  {
    id: 'career-agent', icon: Briefcase, name: 'Career Agent', role: 'Finds the next job',
    body: 'The same discovery engine, pointed at careers. It reads your CV, finds matching vacancies on public job boards, scores each match and prepares tailored applications.',
    points: ['Matches scored against your CV', 'Tailored CVs that only use facts from yours', 'You approve before anything is sent'],
    where: 'Career Agent',
  },
];

const FACTS: Array<[string, string]> = [
  ['249', 'countries and territories you can search, from the same box'],
  ['24', 'business categories, from dental clinics to law firms'],
  ['5', 'touches in a planned campaign: Day 1, 3, 6, 9 and 14'],
  ['7', 'pipeline stages, from identified to customer'],
];

export default function HomeStory() {
  return (
    <div className="rvx" data-rvx-story>
      <StoryMotion />

      {/* ── The three pillars ── */}
      <section id="pillars" className="rvx-section" style={{ paddingTop: 0 }} aria-labelledby="rvx-pillars-title">
        <div className="rvx-wrap-n">
          <div className="rvx-sec-head center rvx-reveal">
            <span className="rvx-eyebrow">Three pillars. One business growth platform.</span>
            <h2 className="rvx-h2" id="rvx-pillars-title">Find customers. Win customers. <span className="rvx-grad">Become visible.</span></h2>
            <p className="rvx-lead">RUNVAX gives businesses AI-powered systems to acquire customers, convert opportunities and increase their visibility, working together as one cycle.</p>
          </div>
          <div className="rvx-anatomy rvx-reveal" style={{ gridTemplateColumns: 'repeat(3, 1fr)' }}>
            {PILLARS.map((p) => (
              <div key={p.t}>
                <p.icon className="w-5 h-5" />
                <span className="rvx-chapter-n">{p.n} · {p.tag.toUpperCase()}</span>
                <b>{p.t}</b>
                <p>{p.d}</p>
                <a href={p.href} className="rvx-small" style={{ fontWeight: 600 }}>See how <ArrowRight className="w-3.5 h-3.5" style={{ display: 'inline', verticalAlign: '-2px' }} /></a>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ── What a result can show (field types, never sample values) ── */}
      <section className="rvx-section" style={{ paddingTop: 0 }} aria-labelledby="rvx-anatomy-title">
        <div className="rvx-wrap-n">
          <div className="rvx-reveal" style={{ display: 'flex', alignItems: 'end', justifyContent: 'space-between', gap: 24, flexWrap: 'wrap' }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <span className="rvx-eyebrow">What every result can include</span>
              <h2 className="rvx-h3" id="rvx-anatomy-title" style={{ fontSize: '1.6rem' }}>More than a name and a phone number.</h2>
            </div>
            <p className="rvx-small" style={{ maxWidth: 360, margin: 0 }}>
              What you see depends on what each business publishes. RUNVAX never invents contact details.
            </p>
          </div>
          <div className="rvx-anatomy rvx-reveal">
            {ANATOMY.map((a) => (
              <div key={a.t}>
                <a.icon className="w-5 h-5" />
                <b>{a.t}</b>
                <p>{a.d}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ── The client acquisition journey ── */}
      <section id="journey" className="rvx-section" style={{ background: 'var(--surface)' }} aria-labelledby="rvx-journey-title">
        <div className="rvx-wrap">
          <div className="rvx-sec-head center rvx-reveal">
            <span className="rvx-eyebrow">The whole journey, in one place</span>
            <h2 className="rvx-h2" id="rvx-journey-title">More than a lead database. <span className="rvx-grad">From first search to signed client.</span></h2>
            <p className="rvx-lead">Most tools stop at a list. RUNVAX carries each opportunity through five connected stages.</p>
          </div>

          <nav className="rvx-rail" aria-label="Journey stages" data-rail>
            <div className="rvx-rail-line"><i data-rail-fill /></div>
            {CHAPTERS.map((c, i) => (
              <a key={c.id} href={`#${c.id}`} data-rail-step={i}>
                <span className="rvx-rail-n">{c.n}</span>
                <b>{['DISCOVER', 'IDENTIFY', 'ORGANIZE', 'ENGAGE', 'CONVERT'][i]}</b>
              </a>
            ))}
          </nav>

          <div className="rvx-chapters">
            {CHAPTERS.map((c, i) => (
              <article key={c.id} id={c.id} className="rvx-chapter" data-chapter={i} style={{ scrollMarginTop: 100 }}>
                <div className="rvx-chapter-copy rvx-reveal">
                  <span className="rvx-chapter-n">{c.n} · {['DISCOVER', 'IDENTIFY', 'ORGANIZE', 'ENGAGE', 'CONVERT'][i]}</span>
                  <h3>{c.title}</h3>
                  <p className="rvx-body">{c.body}</p>
                  <ul className="rvx-feats">
                    {c.feats.map(([t, d]) => (
                      <li key={t}><Check className="w-4 h-4" /><span><b>{t}.</b> {d}</span></li>
                    ))}
                  </ul>
                  <div className="rvx-modules">
                    {c.modules.map((m) => <span key={m} className="rvx-chip">{m}</span>)}
                  </div>
                </div>
                <div className="rvx-shot" data-shot>
                  <div className="rvx-shot-glow" />
                  <Shot id={c.shot} />
                  <p className="rvx-shot-cap"><Sparkles className="w-3.5 h-3.5" /> {SHOTS[c.shot].caption}</p>
                </div>
              </article>
            ))}
          </div>
        </div>
      </section>

      {/* ── The AI growth team ── */}
      <section id="ai-team" className="rvx-night rvx-team" style={{ position: 'relative' }} aria-labelledby="rvx-team-title">
        <div className="rvx-wrap" style={{ position: 'relative' }}>
          <div className="rvx-sec-head center rvx-reveal">
            <span className="rvx-eyebrow">AI agents behind the three pillars</span>
            <h2 className="rvx-h2" id="rvx-team-title">Five AI agents. <span className="rvx-grad">One growth engine.</span></h2>
            <p className="rvx-lead">Acquire, convert and visibility agents working together: some find customers, some answer and qualify them, and some make sure you get found.</p>
          </div>

          <div className="rvx-orch rvx-reveal" data-orch>
            <svg viewBox="0 0 1080 300" role="img" aria-label="How the agents work together: outbound, Prospect Discovery feeds the Campaign Builder; inbound, the Visibility Agent brings visitors and the Receptionist answers them; both feed your inbox and pipeline. The Career Agent runs the same engine for job seekers.">
              <defs>
                <linearGradient id="rvx-pulse" x1="0" x2="1"><stop offset="0" stopColor="#A78BFA" stopOpacity="0" /><stop offset="1" stopColor="#E0E7FF" /></linearGradient>
                <linearGradient id="rvx-core" x1="0" x2="1" y1="0" y2="1"><stop offset="0" stopColor="#7C3AED" /><stop offset="1" stopColor="#4C1D95" /></linearGradient>
              </defs>
              <text className="lane" x="20" y="38">OUTBOUND</text>
              <text className="lane" x="20" y="208">INBOUND</text>

              {/* paths */}
              <path id="f1" className="flow" d="M250 70 H360" />
              <path id="f2" className="flow" d="M600 70 C680 70 680 150 760 150" />
              <path id="f3" className="flow" d="M250 240 H360" />
              <path id="f4" className="flow" d="M600 240 C680 240 680 150 760 150" />
              <path className="pulse" d="M250 70 H360" data-pulse />
              <path className="pulse" d="M600 70 C680 70 680 150 760 150" data-pulse />
              <path className="pulse" d="M250 240 H360" data-pulse />
              <path className="pulse" d="M600 240 C680 240 680 150 760 150" data-pulse />

              <g className="node"><rect x="20" y="46" width="230" height="50" rx="12" /><text x="40" y="70">AI Prospect Discovery</text><text className="sub" x="40" y="86">finds businesses + owners</text></g>
              <g className="node"><rect x="360" y="46" width="240" height="50" rx="12" /><text x="380" y="70">AI Campaign Builder</text><text className="sub" x="380" y="86">plans + writes outreach</text></g>
              <g className="node"><rect x="20" y="216" width="230" height="50" rx="12" /><text x="40" y="240">AI Visibility Agent</text><text className="sub" x="40" y="256">gets your site found</text></g>
              <g className="node"><rect x="360" y="216" width="240" height="50" rx="12" /><text x="380" y="240">AI Receptionist</text><text className="sub" x="380" y="256">answers + qualifies visitors</text></g>
              <g className="node core"><rect x="760" y="116" width="300" height="68" rx="16" /><text x="784" y="146">Inbox, opportunities + pipeline</text><text className="sub" x="784" y="166">every warm lead in one place</text></g>
            </svg>
          </div>

          <div className="rvx-agents">
            {AGENTS.filter((a) => CAREER_AGENT_ENABLED || a.id !== 'career-agent').map((a) => (
              <article key={a.id} id={a.id} className="rvx-agent rvx-reveal" style={{ scrollMarginTop: 100 }}>
                <span className="rvx-agent-ico"><a.icon className="w-5 h-5" /></span>
                <div>
                  <h3>{a.name}</h3>
                  <span className="rvx-small" style={{ color: '#A78BFA', fontWeight: 600 }}>{a.role}</span>
                </div>
                <p>{a.body}</p>
                <ul>{a.points.map((p) => <li key={p}><Check className="w-3.5 h-3.5" />{p}</li>)}</ul>
                <div className="rvx-agent-foot"><span>In RUNVAX: <b>{a.where}</b></span><span className="rvx-chip rvx-chip-accent" style={{ height: 24, fontSize: '0.7rem' }}><span className="rvx-dot" /> Live</span></div>
              </article>
            ))}
          </div>
        </div>
      </section>

      {/* ── Product tour ── */}
      <section id="showcase" className="rvx-section" aria-labelledby="rvx-show-title">
        <div className="rvx-wrap">
          <div className="rvx-sec-head center rvx-reveal">
            <span className="rvx-eyebrow">Inside the product</span>
            <h2 className="rvx-h2" id="rvx-show-title">See the real thing.</h2>
            <p className="rvx-lead">Every screen below is RUNVAX itself, captured from a working account. No mock-ups.</p>
          </div>
          <ProductShowcase />
        </div>
      </section>

      {/* ── Facts you can check (no invented usage numbers or testimonials) ── */}
      <section className="rvx-section" style={{ background: 'var(--surface)', paddingTop: 100, paddingBottom: 100 }} aria-labelledby="rvx-facts-title">
        <div className="rvx-wrap">
          <div className="rvx-sec-head rvx-reveal" style={{ marginBottom: 40 }}>
            <span className="rvx-eyebrow">Proof you can check</span>
            <h2 className="rvx-h2" id="rvx-facts-title" style={{ fontSize: 'clamp(1.8rem, 3.4vw, 2.6rem)' }}>The best proof is a search. Run one above.</h2>
          </div>
          <div className="rvx-facts rvx-reveal">
            {FACTS.map(([n, t]) => (
              <div className="rvx-fact" key={t}><b>{n}</b><span>{t}</span></div>
            ))}
          </div>
          <div className="rvx-trust">
            <div className="rvx-reveal"><ShieldCheck className="w-5 h-5" /><b>Real data, never invented</b><p>Results come from live business listings. Contact details appear only when a business publishes them, and emails are verified before you send.</p></div>
            <div className="rvx-reveal"><SlidersHorizontal className="w-5 h-5" /><b>You stay in control</b><p>Campaign emails are reviewed before they go. Follow-ups run on their own only when you switch them on, inside your sending window and daily limits.</p></div>
            <div className="rvx-reveal"><Globe2 className="w-5 h-5" /><b>Built for every market</b><p>Neighbourhood-level areas for Nigeria, Ghana, Kenya, South Africa and more, and any city in the world by name or GPS.</p></div>
          </div>
        </div>
      </section>

      {/* ── Closing ── */}
      <section className="rvx-night rvx-close" aria-labelledby="rvx-close-title">
        <CloseNetwork />
        <div className="rvx-wrap rvx-close-in">
          <span className="rvx-eyebrow rvx-reveal">Find clients anywhere. Grow everywhere.</span>
          <h2 className="rvx-display rvx-reveal" id="rvx-close-title">Stop waiting for clients to find you. <span className="rvx-grad">Start finding them.</span></h2>
          <p className="rvx-lead rvx-reveal" style={{ maxWidth: 560 }}>Your first search is free. No card, no setup call.</p>
          <div className="rvx-hero-ctas rvx-reveal">
            <Link href="/auth/signup" className="rvx-btn rvx-btn-primary rvx-btn-lg">Start Finding Clients Free <ArrowRight className="w-4 h-4 rvx-arrow" /></Link>
            <Link href="/auth/signin" className="rvx-btn rvx-btn-ghost rvx-btn-lg">Log in</Link>
          </div>
        </div>
      </section>

      <footer className="rvx-night rvx-foot">
        <div className="rvx-wrap">
          <div className="rvx-foot-grid">
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <Link href="/home-new" className="rvx-logo">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src="/logo-icon.png" alt="" width={30} height={30} /> RUNVAX
              </Link>
              <p className="rvx-small" style={{ maxWidth: 300, margin: 0, color: '#8F96C0' }}>Find customers. Win customers. Become visible.</p>
            </div>
            <div>
              <h4>Product</h4>
              <ul>
                <li><a href="#discover-stage">Acquire customers</a></li>
                <li><a href="#convert">Convert customers</a></li>
                <li><a href="#agent-visibility">Increase visibility</a></li>
                <li><a href="#ai-team">AI agents</a></li>
                {CAREER_AGENT_ENABLED && <li><a href="#career-agent">Career Agent</a></li>}
              </ul>
            </div>
            <div>
              <h4>Solutions</h4>
              <ul>
                <li><Link href="/ai-for-client-acquisition">Growing businesses</Link></li>
                <li><Link href="/for-web-developers">Agencies &amp; web developers</Link></li>
                <li><Link href="/for-ai-agent-builders">AI &amp; automation builders</Link></li>
                <li><Link href="/vs-upwork">Freelancers</Link></li>
              </ul>
            </div>
            <div>
              <h4>Resources</h4>
              <ul>
                <li><Link href="/blog">Blog &amp; guides</Link></li>
                <li><Link href="/faq">Help &amp; FAQ</Link></li>
                <li><Link href="/privacy">Privacy</Link></li>
                <li><Link href="/terms">Terms</Link></li>
              </ul>
            </div>
          </div>
          <div className="rvx-foot-base">
            <span>© {new Date().getFullYear()} RUNVAX. All rights reserved.</span>
            <span><a href="mailto:info@runvax.com">info@runvax.com</a></span>
          </div>
        </div>
      </footer>
    </div>
  );
}
