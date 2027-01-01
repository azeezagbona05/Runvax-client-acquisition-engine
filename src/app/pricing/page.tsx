import Link from 'next/link';
import { redirect } from 'next/navigation';
import { prisma } from '@/lib/prisma';
import { businessBillingOn, naira, priceFor } from '@/lib/business/rules';

export const dynamic = 'force-dynamic';

/** The public price list: the Business Account plans as set in Super Admin. Checkout happens in Billing & Plans, after sign-in. */
export default async function PricingPage() {
  // Until Business Account billing is switched on, the plans live in the home page's pricing section.
  if (!businessBillingOn()) redirect('/#pricing');
  const plans = await prisma.billingPlan.findMany({ where: { isActive: true, isPublic: true }, orderBy: { sortOrder: 'asc' } });
  return (
    <main style={{ minHeight: '100vh', background: '#f8f7fc', color: '#111827', padding: '48px 16px' }}>
      <div style={{ maxWidth: 1040, margin: '0 auto', textAlign: 'center' }}>
        <Link href="/" style={{ color: '#6d28d9', fontWeight: 700, textDecoration: 'none' }}>RUNVAX</Link>
        <h1 style={{ fontSize: 32, margin: '16px 0 8px' }}>One subscription for all your businesses</h1>
        <p style={{ color: '#6b7280' }}>Prices are in naira and charged in naira.</p>
        <div style={{ display: 'grid', gap: 16, gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', marginTop: 32, textAlign: 'left' }}>
          {plans.map((p) => {
            const month = priceFor(p, 'month');
            const year = priceFor(p, 'year');
            return (
              <section key={p.id} style={{ background: '#fff', border: `1px solid ${p.isRecommended ? '#7c3aed' : '#e5e7eb'}`, borderRadius: 16, padding: 20, display: 'flex', flexDirection: 'column', gap: 10 }}>
                <h2 style={{ fontSize: 17, margin: 0 }}>{p.name}{p.isRecommended ? ' · Recommended' : ''}</h2>
                <p style={{ fontSize: 26, fontWeight: 800, margin: 0 }}>{p.isEnterprise || !month ? 'Custom' : naira(month)}{!p.isEnterprise && month ? <span style={{ fontSize: 13, color: '#6b7280' }}> / month</span> : null}</p>
                {!p.isEnterprise && year ? <p style={{ margin: 0, fontSize: 13, color: '#6b7280' }}>or {naira(year)} a year</p> : null}
                <p style={{ margin: 0, fontSize: 14, color: '#6b7280', flex: 1 }}>{p.description}</p>
                <Link href={p.isEnterprise ? '/client-acquisition/help' : '/client-acquisition/settings/billing'} style={{ background: '#7c3aed', color: '#fff', borderRadius: 10, padding: '10px 14px', textAlign: 'center', fontWeight: 600, textDecoration: 'none' }}>{p.isEnterprise ? 'Contact us' : 'Choose plan'}</Link>
              </section>
            );
          })}
        </div>
      </div>
    </main>
  );
}
