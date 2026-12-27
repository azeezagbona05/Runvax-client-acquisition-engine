import { Fragment, type CSSProperties } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { ArrowRight, Check, Plus } from 'lucide-react';
import { WORKFORCE } from '@/lib/workforce';
import { SiteBanner } from '@/components/SiteNotice';
import Header from './Header';
import ScrollFx from './ScrollFx';
import ProductTour from './ProductTour';
import AgentShowcase from './AgentShowcase';
import Vignette from './Vignettes';
import { AUDIENCES, CONSULTANT_STEPS, FAQS, HERO_SHOT, JOURNEY, PILLARS, SIGNIN, SIGNUP } from './content';
import type { HomePricing } from './pricing';
import './marketing.css';

const HEADLINE = 'Everything Your Business Needs to Acquire, Convert and Grow Customers.'.split(' ');

const faqJsonLd = {
  '@context': 'https://schema.org',
  '@type': 'FAQPage',
  mainEntity: FAQS.map((f) => ({ '@type': 'Question', name: f.q, acceptedAnswer: { '@type': 'Answer', text: f.a } })),
};

function SectionHead({ kicker, title, children }: { kicker: string; title: React.ReactNode; children?: React.ReactNode }) {
  return (
    <div className="mk-head" data-reveal>
      <p className="mk-kicker">{kicker}</p>
      <h2>{title}</h2>
      {children && <p className="mk-sub">{children}</p>}
    </div>
  );
}

/** The public home page. Server-rendered; the few interactive parts are small client components. */
export default function MarketingPage({ pricing }: { pricing: HomePricing }) {
  return (
    <div className="mk" id="top">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(faqJsonLd) }} />
      <Header />
      <ScrollFx />

      <main>
        {/* 1. Hero */}
        <section className="mk-hero" data-scroll="hero">
          <div className="mk-scene" aria-hidden>
            <div className="mk-stars" />
            <div className="mk-beams" />
            <div className="mk-floor"><i /></div>
            <div className="mk-horizon" />
          </div>
          <div className="mk-glow mk-glow-a" aria-hidden />
          <div className="mk-glow mk-glow-b" aria-hidden />
          <div className="mk-wrap mk-hero-copy">
            <SiteBanner />
            <p className="mk-pill">One Platform. Everything Your Business Needs to Grow.</p>
            <h1>
              {HEADLINE.map((word, i) => <Fragment key={i}><span className="mk-w" style={{ '--i': i } as CSSProperties}>{word}</span>{' '}</Fragment>)}
              <span className="mk-accent">Powered by AI Agents.</span>
            </h1>
            <p className="mk-sub">Find prospects. Launch campaigns. Automate customer conversations. Convert leads. Increase your online visibility. Manage everything from one intelligent platform.</p>
            <div className="mk-row mk-center">
              <Link href={SIGNUP} className="mk-btn mk-btn-primary mk-btn-lg">Get Started Free <ArrowRight size={18} aria-hidden /></Link>
              <a href="#platform" className="mk-btn mk-btn-ghost mk-btn-lg">Explore Platform</a>
            </div>
            <p className="mk-fine">Free to start · No card needed{pricing.trialDays ? ` · ${pricing.trialDays}-day Pro trial for new accounts` : ''}</p>
          </div>

          <div className="mk-stage mk-wrap">
            <div className="mk-stage-tilt">
              <div className="mk-frame">
                <div className="mk-frame-bar"><i /><i /><i /><span>AI Workforce · Overview</span></div>
                <Image src={HERO_SHOT.src} alt={HERO_SHOT.alt} width={HERO_SHOT.w} height={HERO_SHOT.h} priority sizes="(max-width: 1140px) 94vw, 1060px" />
              </div>
            </div>
            <div className="mk-float mk-float-a" aria-hidden><b>Acquire</b><span>20 businesses found in Lekki</span></div>
            <div className="mk-float mk-float-b" aria-hidden><b>Convert</b><span>New lead captured from website chat</span></div>
            <div className="mk-float mk-float-c" aria-hidden><b>Visibility</b><span>Article ready for your approval</span></div>
          </div>
        </section>

        {/* 2. Platform */}
        <section id="platform" className="mk-section mk-platform" data-scroll="enter">
          <div className="mk-wrap mk-zoom">
            <SectionHead kicker="The platform" title="Three jobs. One connected system.">
              Most businesses stitch together a lead tool, a chat widget, a CRM and a writer. RUNVAX does the whole path, and each part feeds the next.
            </SectionHead>
            {PILLARS.map((p, i) => (
              <article key={p.id} id={p.id} className="mk-pillar" data-flip={i % 2 === 1} data-n={`0${i + 1}`}>
                <div data-reveal>
                  <p className="mk-kicker">{`0${i + 1}`} · {p.kicker}</p>
                  <h3>{p.title}</h3>
                  <p className="mk-sub">{p.promise}</p>
                  <ul>
                    {p.items.map((it) => <li key={it.name}><Check size={16} aria-hidden /><span><b>{it.name}</b> {it.does}</span></li>)}
                  </ul>
                  <Link href={p.link.href} prefetch={false} className="mk-link">{p.link.label} <ArrowRight size={14} aria-hidden /></Link>
                </div>
                <div className="mk-pillar-art" data-reveal data-scroll="enter" data-spot><Vignette id={p.id} /></div>
              </article>
            ))}
          </div>
        </section>

        {/* 3. AI agents */}
        <section id="agents" className="mk-section mk-band">
          <div className="mk-wrap">
            <SectionHead kicker="AI Agents" title="Hire software that does a specific job.">
              Each agent takes one business problem, works from your own information, and tells you when it needs a person.
            </SectionHead>
            <div data-reveal><AgentShowcase /></div>
            <div className="mk-more" data-reveal>
              <p><b>Also ready to set up:</b> Customer Support, Appointment, Shopping Assistant, Order Help and Internal Knowledge agents, or a custom agent with the skills you choose.</p>
              <p className="mk-label">Every account also gets a six-agent campaign team</p>
              <ul>{WORKFORCE.map((w) => <li key={w.id}><b>{w.name}</b><span>{w.role}</span></li>)}</ul>
            </div>
          </div>
        </section>

        {/* 4. Product tour */}
        <section id="tour" className="mk-section">
          <div className="mk-wrap">
            <SectionHead kicker="Product tour" title="See it work, from first search to closed deal." />
          </div>
          <ProductTour />
        </section>

        {/* 5. How it works */}
        <section id="how" className="mk-section mk-band">
          <div className="mk-wrap">
            <SectionHead kicker="How RUNVAX works" title="One customer journey, no copy and paste.">
              What one step produces, the next one picks up.
            </SectionHead>
            <ol className="mk-journey" data-scroll="through">
              {JOURNEY.map((j, i) => (
                <li key={j.verb} data-reveal>
                  <span className="mk-node">{i + 1}</span>
                  <div><h3>{j.title}</h3><p>{j.text}</p></div>
                  <span className="mk-feeds">→ {j.feeds}</span>
                </li>
              ))}
            </ol>
          </div>
        </section>

        {/* 6. Businesses */}
        <section id="businesses" className="mk-section">
          <div className="mk-wrap">
            <SectionHead kicker="Built for your business" title="What it looks like on a normal week." />
            <dl className="mk-audiences">
              {AUDIENCES.map((a) => (
                <div key={a.id} data-reveal data-spot>
                  <dt>{a.who}</dt>
                  <dd>{a.example}<span>{a.uses.join(' · ')}</span></dd>
                </div>
              ))}
            </dl>
          </div>
        </section>

        {/* 7. Consultants */}
        <section id="consultants" className="mk-section mk-consult">
          <div className="mk-wrap mk-consult-in">
            <div data-reveal>
              <p className="mk-kicker">AI consultants and agencies</p>
              <h2>Sell AI services with the infrastructure already built.</h2>
              <p className="mk-sub">Freelancers, consultants and agencies use RUNVAX to find businesses that need AI, then build and run the solution for them.</p>
              <div className="mk-row">
                <Link href={SIGNUP} className="mk-btn mk-btn-primary mk-btn-lg">Build Your AI Agent Business <ArrowRight size={18} aria-hidden /></Link>
                <Link href="/for-ai-agent-builders" prefetch={false} className="mk-link">Read the guide <ArrowRight size={14} aria-hidden /></Link>
              </div>
            </div>
            <ol>
              {CONSULTANT_STEPS.map((s) => <li key={s.t} data-reveal data-spot><h3>{s.t}</h3><p>{s.d}</p></li>)}
            </ol>
          </div>
        </section>

        {/* 8. Pricing */}
        <section id="pricing" className="mk-section mk-band">
          <div className="mk-wrap">
            <SectionHead kicker="Pricing" title={pricing.plans.length ? 'One subscription for your businesses.' : 'Start free. Upgrade when you need more.'}>
              {pricing.plans.length ? 'Plans are priced and charged in naira through Paystack. Dollar figures are estimates.' : 'No card needed to create your account and run your first search.'}
            </SectionHead>
            <div className="mk-prices" data-count={pricing.plans.length + 1} data-reveal>
              <div className="mk-price" data-spot>
                <h3>Free</h3>
                <p className="mk-amount">₦0</p>
                <p className="mk-price-desc">{pricing.trialDays ? `New accounts get ${pricing.trialDays} days of Pro free first.` : 'For trying RUNVAX on your own business.'}</p>
                <ul>{pricing.free.map((f) => <li key={f}><Check size={15} aria-hidden /> {f}</li>)}</ul>
                <Link href={SIGNUP} className="mk-btn mk-btn-ghost">Get Started Free</Link>
              </div>
              {pricing.plans.map((p) => (
                <div key={p.code} className="mk-price" data-rec={p.recommended} data-spot>
                  <h3>{p.name}{p.recommended && <em>Recommended</em>}</h3>
                  <p className="mk-amount">{p.price ?? 'Custom'}{p.price && <small> / month</small>}</p>
                  <p className="mk-price-desc">{[p.usd, p.annual && `or ${p.annual} a year`].filter(Boolean).join(' · ') || p.description}</p>
                  <ul>{p.points.map((f) => <li key={f}><Check size={15} aria-hidden /> {f}</li>)}</ul>
                  {p.enterprise
                    ? <a href="mailto:info@runvax.com?subject=RUNVAX%20Enterprise" className="mk-btn mk-btn-ghost">Contact us</a>
                    : <Link href={SIGNUP} className={`mk-btn ${p.recommended ? 'mk-btn-primary' : 'mk-btn-ghost'}`}>Start with {p.name}</Link>}
                </div>
              ))}
            </div>
            {pricing.plans.length > 0 && <p className="mk-fine mk-price-note">Create your account, then choose your plan under Settings → Billing &amp; Plans. Already with us? <Link href={`${SIGNIN}?callbackUrl=%2Fclient-acquisition%2Fsettings%2Fbilling`} className="mk-link">Log in to upgrade</Link></p>}
          </div>
        </section>

        {/* 9. FAQ and close */}
        <section id="faq" className="mk-section">
          <div className="mk-wrap mk-narrow">
            <SectionHead kicker="Questions" title="Before you sign up." />
            {FAQS.map((f) => (
              <details key={f.q} className="mk-faq" data-spot>
                <summary>{f.q}<Plus size={18} aria-hidden /></summary>
                <p>{f.a}</p>
              </details>
            ))}
          </div>
        </section>

        <section className="mk-final" data-scroll="enter">
          <div className="mk-scene" aria-hidden><div className="mk-stars" /><div className="mk-floor"><i /></div><div className="mk-horizon" /></div>
          <div className="mk-wrap mk-zoom">
            <h2>One Platform. Everything Your Business Needs to Grow.</h2>
            <p className="mk-sub">Create your account, describe your business and run your first search today.</p>
            <div className="mk-row mk-center">
              <Link href={SIGNUP} className="mk-btn mk-btn-light mk-btn-lg">Get Started Free <ArrowRight size={18} aria-hidden /></Link>
              <Link href={SIGNIN} className="mk-btn mk-btn-ghost mk-btn-lg">Log in</Link>
            </div>
          </div>
        </section>
      </main>

      <footer className="mk-footer">
        <div className="mk-wrap mk-footer-in">
          <div>
            <p className="mk-logo">RUNVAX</p>
            <p>AI agents that help your business grow.</p>
          </div>
          <nav aria-label="Product">
            <p>Product</p>
            <Link href="/ai-lead-generation" prefetch={false}>Lead generation</Link>
            <Link href="/campaign-studio" prefetch={false}>Campaign Studio</Link>
            <Link href="/ai-receptionist" prefetch={false}>AI Receptionist</Link>
            <Link href="/ai-crm" prefetch={false}>CRM</Link>
            <Link href="/visibility-agent" prefetch={false}>Visibility Agent</Link>
            <Link href="/find" prefetch={false}>Find businesses</Link>
          </nav>
          <nav aria-label="Resources">
            <p>Resources</p>
            <Link href="/blog" prefetch={false}>Blog</Link>
            <Link href="/faq" prefetch={false}>Help &amp; FAQ</Link>
            <Link href="/ai-agents" prefetch={false}>AI agents</Link>
            <Link href="/ai-for-client-acquisition" prefetch={false}>AI for client acquisition</Link>
          </nav>
          <nav aria-label="Company">
            <p>Company</p>
            <Link href="/privacy" prefetch={false}>Privacy</Link>
            <Link href="/terms" prefetch={false}>Terms</Link>
            <Link href="/data-deletion" prefetch={false}>Data deletion</Link>
            <a href="mailto:info@runvax.com">info@runvax.com</a>
          </nav>
        </div>
        <p className="mk-wrap mk-copy">© {new Date().getFullYear()} Runvax</p>
      </footer>
    </div>
  );
}
