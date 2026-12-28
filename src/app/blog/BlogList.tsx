'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Calendar, Clock, ArrowRight, ChevronRight } from 'lucide-react';

interface Post { slug: string; title: string; description: string; category: string; date: string; readingTime: string }

const CATEGORY_COLORS: Record<string, string> = {
  'Guide':      'bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-300',
  'Cold Email': 'bg-purple-100 text-purple-700 dark:bg-purple-900/30 dark:text-purple-300',
  'Lead Gen':   'bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-300',
  'Strategy':   'bg-orange-100 text-orange-700 dark:bg-orange-900/30 dark:text-orange-300',
  'Tools':      'bg-violet-100 text-violet-700 dark:bg-violet-900/30 dark:text-violet-300',
  'Tutorial':   'bg-cyan-100 text-cyan-700 dark:bg-cyan-900/30 dark:text-cyan-300',
  'Templates':  'bg-pink-100 text-pink-700 dark:bg-pink-900/30 dark:text-pink-300',
  'Resources':  'bg-teal-100 text-teal-700 dark:bg-teal-900/30 dark:text-teal-300',
  'Make Money': 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300',
  'AI Tools':   'bg-indigo-100 text-indigo-700 dark:bg-indigo-900/30 dark:text-indigo-300',
  'Comparison': 'bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-300',
};

/** Phones start with this many titles; "Show more" adds the same again. */
const FIRST = 8;

/**
 * Wider screens show every article as a card. Phones show a short list of titles with a topic picker.
 * Every link stays in the page either way, so search engines still find all the articles.
 */
export default function BlogList({ posts }: { posts: Post[] }) {
  const [topic, setTopic] = useState('');
  const [count, setCount] = useState(FIRST);
  const total = (c: string) => posts.filter((p) => p.category === c).length;
  const topics = Array.from(new Set(posts.map((p) => p.category).filter(Boolean))).sort((a, b) => total(b) - total(a));
  const inTopic = posts.filter((p) => !topic || p.category === topic);
  const onPhone = new Set(inTopic.slice(0, count).map((p) => p.slug));

  return (
    <>
      <label className="md:hidden flex items-center justify-between gap-3 mb-3 text-sm text-gray-500 dark:text-gray-400">
        Topic
        <select value={topic} onChange={(e) => { setTopic(e.target.value); setCount(FIRST); }} className="mk-topic min-h-[44px] max-w-[70%] rounded-xl border px-3 text-base font-semibold">
          <option value="" className="!bg-white !text-gray-900">All articles</option>
          {topics.map((c) => <option key={c} value={c} className="!bg-white !text-gray-900">{c}</option>)}
        </select>
      </label>

      <div className="md:space-y-8">
        {posts.map((post) => (
          <Link key={post.slug} href={`/blog/${post.slug}`} prefetch={false} className={`group ${onPhone.has(post.slug) ? 'block' : 'hidden md:block'}`}>
            <article className="max-md:flex max-md:items-center max-md:gap-3 max-md:py-3.5 max-md:border-b max-md:!border-[var(--line)] md:border border-gray-200 dark:border-gray-800 md:rounded-2xl md:p-6 md:hover:border-blue-300 md:dark:hover:border-blue-700 md:hover:shadow-md transition-all duration-200">
              <div className="hidden md:flex items-center gap-3 mb-3">
                <span className={`text-xs font-medium px-2.5 py-1 rounded-full ${CATEGORY_COLORS[post.category] ?? CATEGORY_COLORS['Guide']}`}>
                  {post.category}
                </span>
                <span className="flex items-center gap-1 text-xs text-gray-400">
                  <Calendar className="w-3 h-3" />
                  {new Date(post.date).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}
                </span>
                <span className="flex items-center gap-1 text-xs text-gray-400">
                  <Clock className="w-3 h-3" />
                  {post.readingTime}
                </span>
              </div>
              <div className="min-w-0 max-md:flex-1">
                <h2 className="max-md:!text-base max-md:!leading-snug text-xl font-semibold text-gray-900 dark:text-white group-hover:text-blue-600 dark:group-hover:text-blue-400 transition-colors md:mb-2">
                  {post.title}
                </h2>
                <p className="md:hidden mt-1 text-sm text-gray-500 dark:text-gray-400">{[post.category, post.readingTime].filter(Boolean).join(' · ')}</p>
              </div>
              <ChevronRight className="md:hidden w-5 h-5 shrink-0 text-gray-400" aria-hidden />
              <p className="hidden md:block text-gray-500 dark:text-gray-400 text-sm leading-relaxed mb-4">
                {post.description}
              </p>
              <div className="hidden md:flex items-center gap-1 text-sm text-blue-600 dark:text-blue-400 font-medium">
                Read article <ArrowRight className="w-4 h-4 group-hover:translate-x-1 transition-transform" />
              </div>
            </article>
          </Link>
        ))}
      </div>

      {inTopic.length > count && (
        <button type="button" onClick={() => setCount((n) => n + FIRST)} className="md:hidden w-full min-h-[48px] mt-4 rounded-2xl border !border-[var(--line)] font-semibold text-blue-600 dark:text-blue-400">
          Show more
        </button>
      )}
    </>
  );
}
