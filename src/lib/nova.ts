// Nova's writing: a daily batch of posts about what RUNVAX does. No database here, so it can be
// run on its own to preview a batch.
import OpenAI from 'openai';
import { DOCS } from './helpDocs';

export const POSTS_PER_DAY = 6;

const READERS = [
  'freelance web designers', 'web development studios', 'AI automation agencies', 'digital marketing agencies',
  'SEO consultants', 'IT service providers', 'B2B consultants', 'small business owners', 'social media managers',
  'copywriters', 'graphic design studios', 'sales teams at small companies',
];

const SUBJECTS = [
  'finding businesses to contact by industry and city', 'having a whole email sequence written from a plain-English goal',
  'follow-ups that only go to the people who meet a condition', 'keeping replies and interested people in one place',
  'moving people through a pipeline', 'the Visibility Agent that writes articles for your site',
  'the Sales Assistant that chats with your website visitors', 'reviewing every email before it is sent',
  'sending limits and protecting your sender reputation', 'sending from your own mailbox', 'unsubscribes and respectful outreach',
];

const ANGLES = [
  'the problem it solves and what changes day to day', 'a practical step-by-step walkthrough',
  'common mistakes and how to avoid them', 'how it compares with doing the same work by hand',
  'questions a first-time user asks, answered',
];

export interface DraftedPost { slug: string; title: string; description: string; tags: string[]; body: string }

/** The six topics for a given day. The three lists have no common length, so combinations take months to repeat. */
export function topicsFor(date: Date): string[] {
  const day = Math.floor(date.getTime() / 86_400_000);
  return Array.from({ length: POSTS_PER_DAY }, (_, i) => {
    const n = day * POSTS_PER_DAY + i;
    return `For ${READERS[n % READERS.length]}: ${SUBJECTS[n % SUBJECTS.length]}. Angle: ${ANGLES[n % ANGLES.length]}.`;
  });
}

export const productFacts = () => DOCS.filter((d) => d.section !== 'Troubleshooting').map((d) => {
  const body = d.body.map((b) => ('p' in b ? b.p : 'tip' in b ? b.tip : ('steps' in b ? b.steps : b.list).join(' '))).join(' ');
  return `## ${d.title}\n${d.summary} ${body}`;
}).join('\n');

async function draftPost(client: OpenAI, topic: string, existingTitles: string[]): Promise<DraftedPost> {
  const completion = await client.chat.completions.create({
    model: 'gpt-4o',
    max_tokens: 3000,
    temperature: 0.8,
    response_format: { type: 'json_object' },
    messages: [{
      role: 'user',
      content: `You write for the RUNVAX blog. Write one post about what RUNVAX can do and the difference it makes.

Topic: ${topic}

These are the only facts you may state about RUNVAX:
"""
${productFacts()}
"""

Rules:
- Never invent features, integrations, prices, statistics, percentages, time saved, customers, testimonials or case studies.
- Describe impact as what the reader can now do, not as measured or guaranteed results.
- Plain, specific English. 700-1000 words, short summary first, markdown headings, no H1, no frontmatter.
- The title must differ clearly from these:
${existingTitles.map((t) => `- ${t}`).join('\n')}

Return strict JSON: { "slug": "kebab-case", "title": "...", "description": "one sentence under 155 characters", "tags": ["..."], "body": "..." }`,
    }],
  });
  const post = JSON.parse(completion.choices[0]?.message?.content ?? '{}') as DraftedPost;
  if (!post.slug || !post.title || !post.body) throw new Error('Model returned an incomplete draft');
  post.slug = post.slug.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  return post;
}

/** Writes the day's posts together. One failing does not lose the others. */
export async function draftBatch(apiKey: string, existing: { slug: string; title: string }[], date = new Date()): Promise<DraftedPost[]> {
  const client = new OpenAI({ apiKey });
  const titles = existing.map((p) => p.title);
  const results = await Promise.allSettled(topicsFor(date).map((t) => draftPost(client, t, titles)));
  const taken = new Set(existing.map((p) => p.slug));
  const posts: DraftedPost[] = [];
  for (const r of results) {
    if (r.status === 'rejected') { console.error('[nova] draft failed:', r.reason); continue; }
    const post = r.value;
    // A file that already exists cannot be added again.
    if (taken.has(post.slug)) post.slug = `${post.slug}-${date.toISOString().slice(0, 10)}-${posts.length + 1}`;
    taken.add(post.slug);
    posts.push(post);
  }
  return posts;
}

export function toMdx(post: DraftedPost, date = new Date()): string {
  return [
    '---',
    `title: ${JSON.stringify(post.title)}`,
    `description: ${JSON.stringify(post.description)}`,
    `date: "${date.toISOString().slice(0, 10)}"`,
    'category: "RUNVAX"',
    `tags: ${JSON.stringify(post.tags ?? [])}`,
    'draft: false', // merging the PR is the review step, so merging publishes
    '---',
    '',
  ].join('\n') + post.body;
}
