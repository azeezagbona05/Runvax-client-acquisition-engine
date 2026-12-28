import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { Bot, CalendarCheck, Check, Globe, Headset, LayoutDashboard, Loader2, MapPin, MessageCircle, Newspaper, Play, Plus, Search, Send, ShoppingBag, Sparkles, Users, WandSparkles, Briefcase } from 'lucide-react';

/*
 * The screens of the two guided tours: RUNVAX's own pages rebuilt small, with sample data, so they can be typed in, clicked and zoomed.
 * Labels follow the real app (AgentBuilder, AgentManage, Workforce Overview, Content & Publishing, Landing pages, Leads, Sales Pipeline):
 * change them together. `data-t` names the parts the camera and the cursor can go to.
 */
export interface Step { say: string; look?: string; point?: string; click?: boolean; zoom?: number; ms?: number }
export interface Chapter { id: string; title: string; text: string; url: (n: number) => string; steps: Step[]; screen: (n: number) => ReactNode }

/** Whether the tour is running, so typing stops when it is paused. */
export const Running = createContext(true);

/** Types its text out while `on`, starting `after` letters' time later; shows all of it once `done`. */
function Type({ text, on, done, speed = 42, after = 0, hint }: { text: string; on: boolean; done: boolean; speed?: number; after?: number; hint?: string }) {
  const run = useContext(Running);
  const [c, setC] = useState(-after);
  useEffect(() => { if (!on) setC(-after); }, [on, after]);
  useEffect(() => {
    if (!on || !run) return;
    const t = setInterval(() => setC((v) => Math.min(text.length, v + 1)), speed);
    return () => clearInterval(t);
  }, [on, run, text, speed]);
  const n = done ? text.length : on ? Math.max(0, c) : 0;
  // The full text always holds its space, so nothing jumps while it is typed.
  if (hint && n === 0) return <span className="gt-hint">{hint}</span>;
  return <span className="gt-type">{text.slice(0, n)}{on && !done && c >= 0 && c < text.length && <u />}<s>{text.slice(n)}</s></span>;
}

const MENU = [
  ['Acquire customers', [['Campaign Studio', WandSparkles], ['Find Prospects', MapPin]]],
  ['Convert customers', [['CRM', Users], ['Inbox', MessageCircle]]],
  ['AI Workforce', [['Workforce Overview', LayoutDashboard], ['My AI Employees', Bot], ['Visibility Agent', Search], ['AI Receptionist', Headset], ['Create AI Employee', Plus]]],
] as const;

function App({ on, title, sub, action, children }: { on: string; title: string; sub?: string; action?: ReactNode; children: ReactNode }) {
  return (
    <div className="gt-app">
      <aside>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <p className="gt-brand"><img src="/logo-icon.webp" alt="" width={26} height={26} />RUNVAX</p>
        {MENU.map(([group, items]) => (
          <div key={group}><small>{group}</small>{items.map(([label, Icon]) => <span key={label} data-on={label === on || undefined}><Icon size={16} />{label}</span>)}</div>
        ))}
      </aside>
      <div className="gt-main">
        <div className="gt-top"><i>S</i><b>Sample Dental Studio</b><em>D</em></div>
        <div className="gt-head"><div><h4>{title}</h4>{sub && <p>{sub}</p>}</div>{action}</div>
        {children}
      </div>
    </div>
  );
}

function Site({ children }: { children: ReactNode }) {
  return <div className="gt-site"><div className="gt-site-bar"><b>Sample Dental Studio</b><span>Services</span><span>Blog</span><span>Contact</span></div>{children}</div>;
}

const Btn = ({ t, children }: { t?: string; children: ReactNode }) => <span className="gt-btn" data-t={t}>{children}</span>;
const Pill = ({ c, children }: { c: 'green' | 'amber' | 'violet' | 'grey'; children: ReactNode }) => <span className={`gt-pill gt-${c}`}>{children}</span>;
const Row = ({ title, sub, side, t, fresh }: { title: string; sub: string; side: ReactNode; t?: string; fresh?: boolean }) => <div className="gt-row" data-t={t} data-fresh={fresh || undefined}><div><b>{title}</b><small>{sub}</small></div><div>{side}</div></div>;

/* ---------- Tour one: AI employees ---------- */

const BUILD = ['Reading your website', 'Understanding the job', 'Writing its role and instructions', 'Choosing its skills', 'Final checks'];
const POSTS = [
  ['How often should your family have a check-up?', '14 Dec 2026, 09:00'],
  ['Teeth whitening: what to expect at your first visit', '18 Dec 2026, 09:00'],
  ['Braces or clear aligners? Questions to ask', '21 Dec 2026, 09:00'],
  ['What to do about a chipped tooth', '28 Dec 2026, 09:00'],
] as const;

function receptionist(n: number) {
  if (n === 0) return <Overview />;
  if (n <= 3) return (
    <App on="Create AI Employee" title="Create AI Employee" sub="Describe the responsibility. You review the proposed setup.">
      <section className="gt-card">
        <h5>1. Choose what the agent should do</h5>
        <div className="gt-two">
          <div className="gt-pick" data-t="pick" data-on={n > 1 || undefined}><Headset size={18} /><b>AI Receptionist</b><small>Answers, takes details and books</small></div>
          <div className="gt-pick"><Newspaper size={18} /><b>Visibility Agent</b><small>Writes articles on a schedule</small></div>
          <div className="gt-pick gt-wide"><Briefcase size={18} /><b>Sales</b><small>Recommends the right offer</small></div>
          <div className="gt-pick gt-wide"><ShoppingBag size={18} /><b>Shopping Assistant</b><small>Helps people find a product</small></div>
        </div>
      </section>
      <section className="gt-card" data-t="form">
        <h5>2. Tell it about your business</h5>
        <div className="gt-field gt-tall"><Type text="We are a dental clinic, open Monday to Saturday. Answer patients’ questions and book their visits." on={n === 2} done={n > 2} speed={38} after={10} /></div>
        <h5>Your website</h5>
        <div className="gt-field"><Type text="sampledental.com" on={n === 2} done={n > 2} speed={45} after={92} /></div>
        <Btn t="build"><Sparkles size={15} /> Build my agent</Btn>
      </section>
    </App>
  );
  if (n === 4) return (
    <App on="Create AI Employee" title="Create AI Employee">
      <section className="gt-card" data-t="building"><h5 className="gt-big">Building your agent…</h5><div className="gt-bar"><i /></div>
        <ul className="gt-build">{BUILD.map((b, i) => <li key={b} style={{ animationDelay: `${0.3 + i * 0.8}s` }}><Check size={15} />{b}</li>)}</ul></section>
    </App>
  );
  if (n === 5) return (
    <App on="Create AI Employee" title="Review your AI Receptionist">
      <section className="gt-card" data-t="review">
        <h5>Agent name</h5><div className="gt-field">Front Desk</div>
        <h5>Role</h5><div className="gt-field gt-tall">Welcome patients, answer from the clinic’s own information, and book visits.</div>
        <h5>Skills</h5><div className="gt-chips"><span>Answers from your information</span><span>Lead capture</span><span>Appointment booking</span><span>Hand over to a person</span></div>
        <Btn t="save"><Check size={15} /> Save agent</Btn>
      </section>
    </App>
  );
  if (n === 6 || n === 7) return (
    <App on="AI Receptionist" title="Front Desk" sub="AI Receptionist" action={n === 6 ? <Btn t="switch"><Play size={14} /> Switch on</Btn> : <Pill c="green">● Running</Pill>}>
      <section className="gt-card" data-t="deploy"><h5>Website chat</h5><p>Paste this one line on your website.</p><code>&lt;script src=&quot;https://runvax.com/runvax-chat.js&quot; …&gt;&lt;/script&gt;</code>
        <div className="gt-two"><div className="gt-pick"><Globe size={18} /><b>Your website</b><small>{n === 7 ? 'Answering visitors' : 'Ready'}</small></div><div className="gt-pick"><Send size={18} /><b>Telegram bot</b><small>Connect when you like</small></div></div></section>
    </App>
  );
  return (
    <Site>
      <div className="gt-hero"><h4>Healthy teeth, happy family</h4><p>Dental care for all ages.</p></div>
      <div className="gt-chat" data-t="chat">
        <p><Headset size={16} /> Front Desk <small>21:14</small></p>
        <div><span className="gt-in">Do you do teeth whitening? Can I come on Friday?</span>
          <span className="gt-out" style={{ animationDelay: '1.1s' }}>Yes, it takes about 60 minutes. Friday 10:00 or 14:30?</span>
          {n > 8 && <><span className="gt-in" style={{ animationDelay: '.3s' }}>10:00 please. I’m Ada.</span><span className="gt-ok" style={{ animationDelay: '1.4s' }}><CalendarCheck size={15} /> Visit booked. Lead saved in your CRM.</span></>}
        </div>
      </div>
    </Site>
  );
}

function visibility(n: number) {
  if (n <= 3) return (
    <App on="Visibility Agent" title="Content & Publishing" sub="Your agent’s articles, and where each one goes.">
      <section className="gt-card" data-t="list"><h5>Articles</h5>
        {[...POSTS].reverse().map(([t, d], i) => {
          const waiting = i === 0 && n < 3;
          return <Row key={t} t={i === 0 ? 'newest' : undefined} title={t} sub={waiting ? 'Written by Sample Dental Visibility' : `Published ${d}`} fresh={i === 0 && n === 3}
            side={waiting ? <>{n < 2 && <Pill c="amber">Waiting for you</Pill>}{n === 2 && <Btn t="approve"><Check size={14} /> Approve</Btn>}</> : <Pill c="green">Published</Pill>} />;
        })}
      </section>
    </App>
  );
  return (
    <Site>
      <div className="gt-blog"><h4>From our blog</h4>
        <div>{[...POSTS].reverse().map(([t, d], i) => <article key={t} data-t={i === 0 ? 'post' : undefined}><i data-k={i} /><time>{d}</time><b>{t}</b><small>Read more →</small></article>)}</div>
      </div>
    </Site>
  );
}

function Overview() {
  return (
    <App on="Workforce Overview" title="Workforce Overview" sub="What your AI employees are doing for this workspace." action={<Btn t="create"><Plus size={15} /> Create AI Employee</Btn>}>
      <section className="gt-card" data-t="results"><h5>Results, last 30 days</h5>
        <div className="gt-kpis">{[['Leads captured', 18], ['Visitor conversations', 64], ['Articles published', 4], ['Campaign replies', 9]].map(([l, v]) => <div key={l}><small>{l}</small><b>{v}</b></div>)}</div></section>
      <section className="gt-card" data-t="activity"><h5>Recent activity</h5>
        <Row title="Booked a visit and captured a lead" sub="Front Desk · Ada Okafor" side={<Pill c="green">Completed</Pill>} />
        <Row title="Published an article" sub="Sample Dental Visibility · What to do about a chipped tooth" side={<Pill c="green">Completed</Pill>} />
        <Row title="Answered a visitor" sub="Front Desk · Chidi Nwosu" side={<Pill c="green">Completed</Pill>} /></section>
      <section className="gt-card" data-t="needs"><h5>Needs you</h5>
        <Row title="Article waiting for your approval" sub="Sample Dental Visibility · Five habits that protect children’s teeth" side={<Pill c="amber">Waiting for you</Pill>} /></section>
    </App>
  );
}

const AGENTS: Chapter[] = [
  {
    id: 'receptionist', title: 'Create an AI Receptionist', text: 'It answers customers and books them in, even at night.',
    url: (n) => (n === 0 ? 'runvax.com/overview' : n < 6 ? 'runvax.com/agents/new' : n < 8 ? 'runvax.com/agents' : 'sampledental.com'), screen: receptionist,
    steps: [
      { say: 'Click “Create AI Employee”.', point: 'create', click: true, ms: 4200 },
      { say: 'Choose the job. Here, a receptionist.', look: 'pick', point: 'pick', click: true, zoom: 1.35, ms: 3800 },
      { say: 'Describe your business in your own words.', look: 'form', point: 'form', zoom: 1.35, ms: 6000 },
      { say: 'Click “Build my agent”.', look: 'form', point: 'build', click: true, zoom: 1.35, ms: 3200 },
      { say: 'RUNVAX reads your website and writes the setup.', look: 'building', zoom: 1.45, ms: 5800 },
      { say: 'Check what it wrote, change anything, and save.', look: 'review', point: 'save', click: true, zoom: 1.25, ms: 5200 },
      { say: 'Switch it on.', look: 'switch', point: 'switch', click: true, zoom: 1.4, ms: 3600 },
      { say: 'Paste one line on your website. That’s the setup done.', look: 'deploy', zoom: 1.35, ms: 4600 },
      { say: 'A customer writes at 21:14. It answers straight away.', look: 'chat', zoom: 1.5, ms: 5000 },
      { say: 'It books the visit and saves the lead for you.', look: 'chat', zoom: 1.5, ms: 5600 },
    ],
  },
  {
    id: 'visibility', title: 'Get found online', text: 'The Visibility Agent writes posts and publishes them on your website.',
    url: (n) => (n < 4 ? 'runvax.com/visibility/content' : 'sampledental.com/blog'), screen: visibility,
    steps: [
      { say: 'The Visibility Agent writes posts for you, on a schedule.', ms: 5000 },
      { say: 'A new one is ready. It waits for your approval.', look: 'newest', zoom: 1.45, ms: 4400 },
      { say: 'Read it, then click “Approve”.', look: 'newest', point: 'approve', click: true, zoom: 1.45, ms: 3800 },
      { say: 'Published, with the date and time.', look: 'newest', zoom: 1.45, ms: 4600 },
      { say: 'Every post now appears on your own website.', ms: 5200 },
      { say: 'Customers see a business that is active and answers their questions.', look: 'post', zoom: 1.5, ms: 5600 },
    ],
  },
  {
    id: 'report', title: 'See what they did', text: 'One report shows the work of every AI employee.',
    url: () => 'runvax.com/overview', screen: () => <Overview />,
    steps: [
      { say: 'Open the Workforce Overview any time.', ms: 4600 },
      { say: 'See the results: leads, conversations, posts and replies.', look: 'results', zoom: 1.35, ms: 5600 },
      { say: 'See who did what, one line for each job.', look: 'activity', zoom: 1.35, ms: 6000 },
      { say: 'And see the few things that need you.', look: 'needs', zoom: 1.35, ms: 5200 },
    ],
  },
];

/* ---------- Tour two: from campaign to customer ---------- */

const PROMPT = 'Promote our teeth whitening to adults in the city. I want appointment enquiries.';

/** The campaign's own public page, small beside the editor or full size. `fill` is how far the visitor has got. */
function Page({ fill = 0 }: { fill?: 0 | 1 | 2 }) {
  return (
    <div className="gt-lp">
      <div><b>Sample Dental Studio</b><h4>A brighter smile in one visit</h4><p>Safe teeth whitening by qualified dentists. About 60 minutes.</p></div>
      <div className="gt-lp-form" data-t="lead">
        <b>Book your visit</b>
        <span><Type hint="Your name" text="Ben Carter" on={fill === 1} done={fill === 2} speed={65} after={14} /></span>
        <span><Type hint="Email" text="ben@example.test" on={fill === 1} done={fill === 2} speed={65} after={26} /></span>
        <span><Type hint="When suits you?" text="Friday morning, if possible" on={fill === 1} done={fill === 2} speed={60} after={46} /></span>
        <em data-t="book">Request an appointment</em>
      </div>
    </div>
  );
}

function describe(n: number) {
  if (n <= 1) return (
    <App on="Campaign Studio" title="Landing pages" sub="Describe it, and RUNVAX writes the page and the form.">
      <section className="gt-card" data-t="prompt"><h5>Create a landing page</h5>
        <div className="gt-field gt-tall"><Type text={PROMPT} on={n === 0} done={n > 0} speed={45} /></div>
        <Btn t="page"><Sparkles size={15} /> Create page</Btn></section>
      <section className="gt-card"><h5>Your pages</h5><Row title="Free check-up week" sub="Published" side={<Pill c="green">Published</Pill>} /></section>
    </App>
  );
  if (n === 2) return (
    <App on="Campaign Studio" title="Landing pages">
      <section className="gt-card gt-wait" data-t="wait"><Loader2 size={30} /><h5 className="gt-big">Creating…</h5><p>Writing the headline, the page and the form.</p></section>
    </App>
  );
  if (n <= 4) return (
    <App on="Campaign Studio" title="Landing page" sub="Teeth whitening" action={n === 3 ? <Btn t="publish"><Globe size={15} /> Publish</Btn> : <Pill c="green">● Published</Pill>}>
      <div data-t="preview" className="gt-preview"><Page /></div>
    </App>
  );
  return <Page />;
}

const LEADS = [['Ada Okafor', 'Check-up', 'AI Receptionist', '27 Dec, 21:16'], ['Dana Lee', 'Braces', 'Website form', '26 Dec, 15:40'], ['Chidi Nwosu', 'Check-up', 'Manual', '23 Dec, 10:05']];

function capture(n: number) {
  if (n <= 1) return <Page fill={n === 0 ? 1 : 2} />;
  return (
    <App on="CRM" title="Leads" sub="Every enquiry from every channel." action={<Btn>Add lead</Btn>}>
      <section className="gt-card gt-table"><div className="gt-tr gt-th"><span>Contact</span><span>Service</span><span>Source</span><span>Status</span><span>Added</span></div>
        <div className="gt-tr" data-t="new" data-fresh><span><b>Ben Carter</b></span><span>Teeth whitening</span><span>Campaign</span><span><Pill c="amber">New</Pill></span><span>28 Dec, 09:12</span></div>
        {LEADS.map(([a, b, c, d]) => <div className="gt-tr" key={a}><span><b>{a}</b></span><span>{b}</span><span>{c}</span><span><Pill c="violet">Contacted</Pill></span><span>{d}</span></div>)}
      </section>
    </App>
  );
}

function convert(n: number) {
  if (n <= 3) return (
    <App on="CRM" title="Ben Carter" sub="Teeth whitening · from your campaign page" action={<Pill c={n === 3 ? 'violet' : 'amber'}>{n === 3 ? 'Replied' : 'Following up'}</Pill>}>
      <section className="gt-card" data-t="line"><h5>Timeline</h5>
        <Row t="e0" title="New lead. Follow-up started" sub="28 Dec, 09:12 · New enquiry follow-up" side={<Pill c="green">Automatic</Pill>} />
        {n >= 1 && <Row t="e1" fresh={n === 1} title="Email sent: “Your whitening visit, Ben”" sub="28 Dec, 09:20 · Hi Ben, thanks for asking about whitening. Friday 10:00 is free…" side={<Pill c="green">Sent</Pill>} />}
        {n >= 2 && <Row t="e2" fresh={n === 2} title="No reply yet. Second email sent" sub="30 Dec, 09:20 · Hi Ben, would you still like the Friday visit?" side={<Pill c="green">Sent</Pill>} />}
        {n >= 3 && <Row t="e3" fresh title="Ben replied: “Yes please, book me in.”" sub="30 Dec, 11:03 · Follow-ups stopped" side={<Pill c="violet">Reply</Pill>} />}
      </section>
    </App>
  );
  return (
    <App on="CRM" title="Sales pipeline" sub="What you might sell, to whom, and how far along it is.">
      <div className="gt-board" data-t="board" data-won={n === 5 || undefined}>
        {['New', 'Contacted', 'Proposal', 'Won'].map((s) => <div key={s} data-t={s === 'Won' ? 'won' : undefined}><b>{s}</b></div>)}
        <p data-t="deal"><b>Ben Carter</b><small>Teeth whitening</small><em>₦150,000</em></p>
      </div>
    </App>
  );
}

const CAMPAIGN: Chapter[] = [
  {
    id: 'describe', title: 'Describe your campaign', text: 'RUNVAX creates the landing page and the form.',
    url: (n) => (n < 5 ? 'runvax.com/campaign-studio' : 'runvax.com/c/teeth-whitening'), screen: describe,
    steps: [
      { say: 'Say what you want to promote, in plain words.', look: 'prompt', point: 'prompt', zoom: 1.35, ms: 6000 },
      { say: 'Click “Create page”.', look: 'prompt', point: 'page', click: true, zoom: 1.35, ms: 3200 },
      { say: 'It writes the page and the form for you.', look: 'wait', zoom: 1.3, ms: 3400 },
      { say: 'Look it over, then click “Publish”.', point: 'publish', click: true, ms: 5200 },
      { say: 'Your page is live.', look: 'preview', zoom: 1.15, ms: 4000 },
      { say: 'Share the link in your ads, posts and messages.', ms: 4800 },
    ],
  },
  {
    id: 'capture', title: 'Leads go to your CRM', text: 'Someone fills the form, and they appear in your list.',
    url: (n) => (n < 2 ? 'runvax.com/c/teeth-whitening' : 'runvax.com/crm/leads'), screen: capture,
    steps: [
      { say: 'Ben sees your page and fills in the form.', look: 'lead', point: 'lead', zoom: 1.4, ms: 5400 },
      { say: 'He asks for an appointment.', look: 'lead', point: 'book', click: true, zoom: 1.4, ms: 3400 },
      { say: 'He is in your CRM straight away. Nothing to copy.', ms: 5000 },
      { say: 'You see who, what they want, where from and when.', look: 'new', zoom: 1.3, ms: 5400 },
    ],
  },
  {
    id: 'convert', title: 'Follow-up turns it into a sale', text: 'The follow-up you switched on writes to them until they reply.',
    url: (n) => (n < 4 ? 'runvax.com/crm/leads/ben-carter' : 'runvax.com/crm/pipeline'), screen: convert,
    steps: [
      { say: 'The follow-up picks up the new lead.', look: 'e0', zoom: 1.35, ms: 4600 },
      { say: 'Minutes later, it sends a personal email.', look: 'e1', zoom: 1.35, ms: 5000 },
      { say: 'No answer? It writes again two days later.', look: 'e2', zoom: 1.35, ms: 5000 },
      { say: 'Ben replies, so the follow-up stops. Now you take over.', look: 'e3', zoom: 1.35, ms: 5000 },
      { say: 'You move the deal along in your pipeline.', look: 'board', point: 'deal', ms: 4000 },
      { say: 'Won. From one sentence to a paying customer.', look: 'board', point: 'won', click: true, ms: 5600 },
    ],
  },
];

export const TOURS = {
  agents: { chapters: AGENTS, end: 'Create your first AI employee', text: 'Start free. No card needed.' },
  campaign: { chapters: CAMPAIGN, end: 'Start your first campaign', text: 'Start free. No card needed.' },
};
