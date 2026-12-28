'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowRight, Check } from 'lucide-react';
import { SIGNIN, SIGNUP } from './content';
import type { HomePricing } from './pricing';

/** Free and paid plans with a monthly / yearly switch, and the custom package underneath. */
export default function PricingPlans({ pricing }: { pricing: HomePricing }) {
  const [yearly, setYearly] = useState(false);
  const [full, setFull] = useState(false); // phones list only names and prices until asked
  const [inNigeria, setInNigeria] = useState(false);
  useEffect(() => { setInNigeria(Intl.DateTimeFormat().resolvedOptions().timeZone === 'Africa/Lagos'); }, []);

  const paid = pricing.plans.filter((p) => !p.enterprise);
  const onSale = pricing.onSale !== false;
  const hasYear = paid.some((p) => p.annual);
  const year = yearly && hasYear;

  return (
    <>
      {hasYear && (
        <div className="mk-billing" role="group" aria-label="Billing period">
          <button type="button" aria-pressed={!year} onClick={() => setYearly(false)}>Monthly</button>
          <button type="button" aria-pressed={year} onClick={() => setYearly(true)}>Annually{paid.every((p) => p.saving) && <em>2 months free</em>}</button>
        </div>
      )}
      <div className="mk-prices" data-count={paid.length + 1} data-full={full || undefined} data-reveal>
        <div className="mk-price" data-spot>
          <h3>Free</h3>
          <p className="mk-amount">₦0</p>
          <p className="mk-price-desc">{pricing.trialDays ? `New accounts get ${pricing.trialDays} days of Pro free first.` : 'For trying RUNVAX on your own business.'}</p>
          <ul>{pricing.free.map((f) => <li key={f}><Check size={15} aria-hidden /> {f}</li>)}</ul>
          <Link href={SIGNUP} className="mk-btn mk-btn-ghost">Get Started Free</Link>
        </div>
        {paid.map((p) => {
          const price = year ? p.annual : p.price;
          const usd = year ? p.usdAnnual : p.usd;
          return (
            <div key={p.code} className="mk-price" data-rec={p.recommended} data-spot>
              <h3>{p.name}{p.recommended && <em>Recommended</em>}</h3>
              <p className="mk-amount" aria-live="polite">{price}<small> / {year ? 'year' : 'month'}</small></p>
              <p className="mk-price-note-line">{year ? `Billed once a year, upfront${p.saving ? `. Save ${p.saving}` : ''}` : 'Billed monthly'}{usd && !inNigeria && <span> · {usd}</span>}</p>
              <p className="mk-price-desc">{p.description}</p>
              <ul>{p.points.map((f) => <li key={f}><Check size={15} aria-hidden /> {f}</li>)}</ul>
              <Link href={SIGNUP} className={`mk-btn ${p.recommended ? 'mk-btn-primary' : 'mk-btn-ghost'}`}>{onSale ? `Start with ${p.name}` : 'Start free'}</Link>
            </div>
          );
        })}
      </div>
      <button type="button" className="mk-price-more" aria-expanded={full} onClick={() => setFull((v) => !v)}>{full ? 'Show less' : 'See what’s included'}</button>
      {paid.length > 0 && (
        <p className="mk-fine mk-price-note" data-full={full || undefined}>
          {onSale
            ? <>Create your account, then choose your plan under Settings → Billing &amp; Plans. Already with us? <Link href={`${SIGNIN}?callbackUrl=%2Fclient-acquisition%2Fsettings%2Fbilling`} className="mk-link">Log in to upgrade</Link></>
            : <>Paid plans are not open for checkout yet. Start free today and upgrade when they open.</>}
          {' '}All plans are charged in Nigerian naira through Paystack; dollar figures are estimates.
        </p>
      )}
      {pricing.plans.length > 0 && (
        <div className="mk-enterprise" data-reveal data-spot>
          <div>
            <p className="mk-kicker">Enterprise · custom</p>
            <h3>Need something bigger? Let’s build your plan.</h3>
            <p>For larger organisations with several teams, more businesses or particular requirements. Limits, onboarding and commercial terms are agreed with you.</p>
          </div>
          <Link href="/contact-sales" prefetch={false} className="mk-btn mk-btn-light mk-btn-lg">Talk to Sales <ArrowRight size={18} aria-hidden /></Link>
        </div>
      )}
    </>
  );
}
