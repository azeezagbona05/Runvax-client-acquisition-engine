import type { Metadata } from 'next';
import Link from 'next/link';
import { SITE_URL, BRAND, TAGLINE, abs } from '@/lib/seo';
import { PRODUCT_PAGES, productByPath, type ProductPage as Page } from '@/lib/productPages';

const link = 'text-indigo-400 hover:text-indigo-300 underline underline-offset-2';

/** Metadata for a product page: absolute title, unique description, canonical, Open Graph, X card, robots. */
export function productMetadata(path: string): Metadata {
  const p = productByPath(path);
  const url = abs(p.path);
  return {
    title: { absolute: p.title },
    description: p.description,
    alternates: { canonical: url },
    openGraph: { type: 'website', url, siteName: BRAND, title: p.title, description: p.description, images: [{ url: `${SITE_URL}/og`, width: 1200, height: 630, alt: `${BRAND} — ${p.name}` }] },
    twitter: { card: 'summary_large_image', title: p.title, description: p.description, images: [`${SITE_URL}/og`] },
    robots: { index: true, follow: true },
  };
}

function jsonLd(p: Page) {
  const url = abs(p.path);
  return {
    '@context': 'https://schema.org',
    '@graph': [
      { '@type': 'WebPage', '@id': `${url}#webpage`, url, name: p.title, description: p.description, isPartOf: { '@id': `${SITE_URL}/#website` }, about: { '@id': `${SITE_URL}/#software` }, inLanguage: 'en', dateModified: p.lastModified },
      {
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'Home', item: SITE_URL },
          ...(p.path === '/ai-agents' ? [] : [{ '@type': 'ListItem', position: 2, name: 'AI agents', item: abs('/ai-agents') }]),
          { '@type': 'ListItem', position: p.path === '/ai-agents' ? 2 : 3, name: p.name, item: url },
        ],
      },
      { '@type': 'FAQPage', mainEntity: p.faqs.map((f) => ({ '@type': 'Question', name: f.q, acceptedAnswer: { '@type': 'Answer', text: f.a } })) },
    ],
  };
}

export default function ProductPageView({ path }: { path: string }) {
  const p = productByPath(path);
  const related = p.related.map((r) => PRODUCT_PAGES.find((x) => x.path === r)).filter((x): x is Page => !!x);
  const extra = p.related.filter((r) => !PRODUCT_PAGES.some((x) => x.path === r));
  const label = (r: string) => ({ '/blog': 'RUNVAX blog', '/ai-for-client-acquisition': 'AI for client acquisition', '/vs-clay': 'RUNVAX vs Clay' }[r] ?? r);
  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd(p)) }} />
      <main className="min-h-screen bg-gray-950 text-white">
        <div className="max-w-4xl mx-auto px-4 py-16">
          <nav aria-label="Breadcrumb" className="mk-phone-cut text-xs text-gray-500 mb-8">
            <Link href="/" className="hover:text-gray-300">Home</Link>
            {p.path !== '/ai-agents' && <> / <Link href="/ai-agents" className="hover:text-gray-300">AI agents</Link></>} / <span className="text-gray-400">{p.name}</span>
          </nav>

          <header className="text-center mb-14">
            <span className="inline-block text-xs font-semibold tracking-widest uppercase text-indigo-400 mb-3">{p.eyebrow}</span>
            <h1 className="text-4xl md:text-5xl font-bold mb-6 leading-tight">{p.h1}<br /><span className="text-indigo-400">{p.h1Accent}</span></h1>
            <p className="text-gray-400 text-lg max-w-2xl mx-auto mb-8">{p.lead}</p>
            <a href="/auth/signup" className="inline-flex items-center gap-2 bg-indigo-600 hover:bg-indigo-500 transition-colors text-white font-semibold px-8 py-4 rounded-xl text-lg">Start free &rarr;</a>
            <p className="mk-phone-cut text-xs text-gray-500 mt-4">{TAGLINE}</p>
          </header>

          <section className="mk-phone-cut mb-14 bg-gray-900 border border-gray-800 rounded-2xl p-8">
            <h2 className="text-2xl font-bold mb-3">What is the {p.name === 'AI agents' ? 'RUNVAX platform' : `RUNVAX ${p.name}`}?</h2>
            <p className="text-gray-300 leading-relaxed">{p.definition}</p>
            <p className="text-xs text-gray-500 mt-4">Part of: {p.pillar}</p>
          </section>

          <section className="mk-phone-cut mb-14">
            <h2 className="text-2xl font-bold mb-6 text-center">The problem it solves</h2>
            <ul className="space-y-3">
              {p.problems.map((x) => <li key={x} className="bg-gray-900 border border-gray-800 rounded-2xl px-5 py-4 text-gray-300 text-sm">{x}</li>)}
            </ul>
          </section>

          <section className="mb-14 bg-gray-900 border border-gray-800 rounded-2xl p-8">
            <h2 className="text-2xl font-bold mb-4">How it works</h2>
            <ol className="space-y-3 text-gray-300 text-sm">
              {p.steps.map((s, i) => (
                <li key={s} className="flex gap-3">
                  <span className="w-6 h-6 rounded-md bg-indigo-600/20 text-indigo-400 text-xs font-bold flex items-center justify-center flex-shrink-0">{i + 1}</span>
                  <span>{s}</span>
                </li>
              ))}
            </ol>
          </section>

          <section className="mb-14">
            <h2 className="text-2xl font-bold mb-6 text-center">What it includes</h2>
            <div className="grid md:grid-cols-2 gap-3">
              {p.capabilities.map((c) => (
                <div key={c.t} className="bg-gray-900 border border-gray-800 rounded-2xl p-5">
                  <h3 className="font-semibold text-indigo-400 mb-1">{c.t}</h3>
                  <p className="mk-phone-cut text-gray-400 text-sm">{c.d}</p>
                </div>
              ))}
            </div>
          </section>

          <section className="mk-phone-cut mb-14 bg-gray-900 border border-gray-800 rounded-2xl p-8">
            <h2 className="text-2xl font-bold mb-3">How it is different</h2>
            <p className="text-gray-300 leading-relaxed">{p.distinct}</p>
          </section>

          <section className="mk-phone-cut mb-14 text-sm text-gray-400 leading-relaxed">
            <span className="font-semibold text-gray-300">Related:</span>{' '}
            {related.map((r, i) => <span key={r.path}>{i > 0 && ' · '}<Link href={r.path} className={link}>{r.name}</Link></span>)}
            {extra.map((r) => <span key={r}> · <Link href={r} className={link}>{label(r)}</Link></span>)}
          </section>

          <section className="mk-phone-cut mb-14">
            <h2 className="text-2xl font-bold mb-6 text-center">Questions</h2>
            <div className="space-y-4">
              {p.faqs.map((f) => (
                <div key={f.q} className="bg-gray-900 border border-gray-800 rounded-2xl p-6">
                  <h3 className="font-semibold text-white mb-2">{f.q}</h3>
                  <p className="text-gray-400 text-sm leading-relaxed">{f.a}</p>
                </div>
              ))}
            </div>
          </section>

          <section className="rounded-2xl bg-indigo-900/30 border border-indigo-800/50 p-10 text-center">
            <h2 className="text-3xl font-bold mb-3">Find. Attract. Convert. Grow.</h2>
            <p className="text-gray-400 mb-8 max-w-xl mx-auto">Create a free account and put your first agent to work.</p>
            <div className="flex flex-col sm:flex-row gap-4 justify-center">
              <a href="/auth/signup" className="inline-flex items-center justify-center bg-indigo-600 hover:bg-indigo-500 transition-colors text-white font-semibold px-10 py-4 rounded-xl text-lg">Start free &rarr;</a>
              <Link href="/ai-agents" className="inline-flex items-center justify-center bg-gray-800 hover:bg-gray-700 transition-colors text-white font-semibold px-10 py-4 rounded-xl text-lg">See all agents</Link>
            </div>
          </section>
        </div>
      </main>
    </>
  );
}
