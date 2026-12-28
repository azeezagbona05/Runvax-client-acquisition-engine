import type { Metadata } from 'next';
import { getAllPosts } from '@/lib/blog';
import { SITE_URL, SITE_NAME } from '@/lib/seo';
import { BookOpen } from 'lucide-react';
import BlogList from './BlogList';

export const metadata: Metadata = {
  title: 'RUNVAX Blog | AI Customer Acquisition Guides',
  description: 'Practical guides on finding leads, writing outreach that gets replies, following up, and using AI agents to win customers for your business.',
  alternates: { canonical: `${SITE_URL}/blog` },
  openGraph: {
    title: 'RUNVAX Blog | AI Customer Acquisition Guides',
    description: 'Practical guides on finding leads, outreach, follow-up and using AI agents to grow your business.',
    url: `${SITE_URL}/blog`,
    siteName: SITE_NAME,
    type: 'website',
    images: [{ url: `${SITE_URL}/og`, width: 1200, height: 630 }],
  },
  twitter: {
    card: 'summary_large_image',
    title: 'RUNVAX Blog | AI Customer Acquisition Guides',
    description: 'Guides on finding leads, outreach, follow-up and AI agents for business growth.',
    images: [`${SITE_URL}/og`],
  },
};

export default function BlogPage() {
  const posts = getAllPosts();

  return (
    <div className="min-h-screen bg-white dark:bg-gray-950">
      <div className="max-w-4xl mx-auto px-4 py-6 md:py-16">
        {/* Header */}
        <div className="mb-4 md:mb-12">
          <div className="hidden md:flex items-center gap-2 text-sm text-blue-600 dark:text-blue-400 font-medium mb-3">
            <BookOpen className="w-4 h-4" />
            Runvax Blog
          </div>
          <h1 className="max-md:!text-2xl text-4xl font-bold text-gray-900 dark:text-white md:mb-4">
            Guides for Web Designers & Agencies
          </h1>
          <p className="hidden md:block text-lg text-gray-500 dark:text-gray-400 max-w-2xl">
            How to find clients, write cold emails that convert, and grow your web design business — in Nigeria, Ghana, Kenya, the UK, and beyond.
          </p>
        </div>

        <BlogList posts={posts.map(({ slug, title, description, category, date, readingTime }) => ({ slug, title, description, category, date, readingTime }))} />

        {posts.length === 0 && (
          <div className="text-center py-20 text-gray-400">
            No posts yet — check back soon.
          </div>
        )}
      </div>
    </div>
  );
}
