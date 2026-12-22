# RUNVAX content plan: customer acquisition, not AI trends

Written 2026-12-22 to go with the SEO/GEO repositioning (`043ea00`). Nothing here is published.

**Status (2026-12-22): all twelve topics approved by the owner.** Still open: who generates the product examples, whether Nova's topic list changes, and the author name. No post is written yet.

## Why this plan, and why only 12 posts

The blog has 187 posts, almost all about finding web design clients and cold outreach. Measured by title and slug:

| Topic the new positioning depends on | Existing posts |
|---|---|
| AI receptionist, virtual receptionist | 0 |
| SEO, GEO, visibility, content publishing | 0 |
| Campaigns, landing pages, ad conversion | 0 |
| Lead qualification, appointment booking | 0 |
| Follow-up | 5 (all about cold email) |
| CRM | 3 (all "CRM for freelancers") |
| AI agents | 2 (all "for AI agent builders") |

The seven product pages now say what RUNVAX does. These posts give each one supporting content that earns links and answers the questions people actually search before they buy. Twelve posts, each worth reading, beats a hundred thin ones. The brief said not to mass-produce, and the existing blog already has 61 "Guide" posts competing with each other.

## The twelve posts

Every post links up to its product page and to the `/ai-agents` hub, and the product page links back down to it. Slugs are working names.

### AI agents for business (hub: `/ai-agents`)
1. **`what-are-ai-agents-for-business`**: what an agent is versus a chatbot or an automation rule, with one worked customer-acquisition example from enquiry to booked sale. Intent: informational, top of funnel. This is the pillar hub for the other eleven.
2. **`ai-receptionist-vs-human-receptionist`**: cost, hours, what each handles well, when to use both, and what an AI receptionist should never decide. Intent: commercial comparison. Links to `/ai-receptionist`.
3. **`how-to-automate-customer-follow-up`**: which follow-ups to automate, which need a person, timing, approval, and opt-outs. Intent: how-to, mid funnel. Links to `/ai-lead-follow-up`. Must not duplicate `cold-email-follow-up-sequence-that-works`, which is about cold outreach. This one is about enquiries and leads who already asked.

### Lead generation (hub: `/ai-lead-generation`)
4. **`how-to-qualify-leads-automatically`**: the five questions that sort a lead, how to ask them in chat, and how to score the answers. Links to `/ai-receptionist` and `/ai-crm`.
5. **`how-to-turn-website-visitors-into-enquiries`**: why visitors leave without contacting you, and the fixes in order of effort (answer fast, capture the detail, offer a booking). Links to `/ai-receptionist` and `/campaign-studio`.
6. **`b2b-lead-generation-for-local-service-businesses`**: how to build a target list, what makes a business worth approaching, and what to send first. Must link to the existing `ai-for-client-acquisition-guide` and the Pillar M posts instead of repeating them. Links to `/ai-lead-generation`.

### Marketing and campaigns (hub: `/campaign-studio`)
7. **`how-to-create-a-marketing-campaign-with-ai`**: from a one-paragraph brief to strategy, copy, page and form, with real output shown, and the places a person must still decide. Links to `/campaign-studio`.
8. **`landing-pages-for-ad-campaigns`**: one offer, one action, message match with the ad, and how to raise conversion. This covers "how to improve advertising conversion rates" in one post rather than two thin ones. Links to `/campaign-studio`.
9. **`how-to-measure-a-lead-generation-campaign`**: cost per lead, lead-to-appointment and appointment-to-sale rates, what to track with a pixel and what only the CRM can tell you. Links to `/campaign-studio` and `/ai-crm`.

### SEO and visibility (hub: `/visibility-agent`)
10. **`ai-seo-and-geo-explained`**: what search engines and AI answer engines each look for, what is known and what is guesswork, with no promise of citations. Links to `/visibility-agent`.
11. **`how-automated-content-publishing-works`**: schedule, approval, destinations, quality control, and the real risks (thin, repetitive or inaccurate articles). Links to `/visibility-agent`.
12. **`online-visibility-for-local-businesses`**: Google Business Profile, reviews, a useful website, and fresh content in the order that pays back first. Links to `/visibility-agent` and `/ai-receptionist`.

## Order

1. First: **1, 7, 10**, one hub for each of the three outcomes. They carry the most internal links.
2. Then about two posts a week: 2, 3, 4, 5, 8, 9, 11, 12, 6.
3. Review after the first six. If Search Console shows impressions on the product pages, continue. If not, fix the product pages before writing more.

## What makes each post worth publishing

- **A worked example from the product.** Each post must contain real RUNVAX output or a real screen flow: a generated campaign, a receptionist transcript, an automation with its approval step. Generate it from the product and paste the actual result. Do not invent it.
- **No invented numbers.** No customer counts, conversion lifts, "reply rate" averages or case studies unless they come from RUNVAX data we can show, or a vendor's own page that was fetched and read. This is the Phase 6 rule from `keyword-targets.md`: verify third-party facts at the source and grep for the number after correcting it.
- **Say what RUNVAX does not do.** Same limits as the product pages: no ad account management, no WhatsApp or phone agent, no ranking or citation guarantees.
- **A named author and a date**, and an `updated` date when changed, so the page reads as maintained.
- **Plain answers first.** Each post opens with a two-sentence answer to its question. That helps readers and answer engines alike.
- **No stub sections.** If a post cannot reach roughly 1,200 words without padding, merge it into a neighbour instead of publishing it short.

## Protecting what already ranks

- Do not edit, retitle or redirect existing posts as part of this plan.
- Add one contextual link from a related existing post to each new post when it goes live, so nothing is orphaned. The Phase 6 orphan script in `keyword-targets.md` is the check.
- Before writing posts 3 and 6, read the existing follow-up and lead-gen posts and state in the draft which angle is different.

## The automatic generator

Nova drafts six posts a day from its topic list and opens a pull request. It never publishes directly, so you review every one. Two things to decide:

1. Nova's topic list comes from `keyword-targets.md` and the old pillars. It will keep proposing more web-design and cold-email posts. I'd add these twelve to its list, mark the old pillars as paused, and lower it from six drafts a day to something you can actually review.
2. Nova drafts have no product example by default, and it is the example that makes these posts useful. Those drafts should be treated as outlines.

I haven't changed Nova.

## How we'll know it worked

Google Search Console and Bing Webmaster Tools are not connected yet, so there is no baseline. Once they are:

- Impressions and clicks for each of the eight product pages and twelve posts.
- Queries from the keyword map in the SEO strategy that start to show.
- Sign-ups with the product page or post as the first page seen.
- A monthly check of ten questions asked to ChatGPT, Gemini, Claude and Perplexity ("What is RUNVAX?", "AI receptionist that books appointments", and so on), recording whether RUNVAX is described correctly. This tracks accuracy, not citations, and it is a manual check.

## Needs your decision

1. ~~Approve, cut or change the twelve topics.~~ Approved as listed.
2. Who writes the worked examples. They need product access, so either you or me running the product locally.
3. Whether Nova's list changes as described above.
4. Author name to show on the posts.
