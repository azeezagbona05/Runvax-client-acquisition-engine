import type { Metadata } from 'next';
import { SITE_URL } from '@/lib/seo';
import SalesForm from './SalesForm';

export const metadata: Metadata = {
  title: 'Talk to Sales — RUNVAX Enterprise',
  description: 'Tell us about your organisation and we will put together a RUNVAX plan that fits it.',
  alternates: { canonical: `${SITE_URL}/contact-sales` },
};

export default function ContactSalesPage() {
  return (
    <main className="min-h-screen">
      <div className="max-w-3xl mx-auto px-4 py-16">
        <div className="text-center mb-10">
          <h1 className="text-4xl font-bold mb-4">Talk to Sales</h1>
          <p className="text-gray-400 text-lg">Tell us about your organisation and what you want to achieve. We will reply by email.</p>
        </div>
        <SalesForm />
      </div>
    </main>
  );
}
