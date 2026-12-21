'use client';

/** The pages of the two AI agent categories. Every figure comes from the agent APIs, which only answer for the selected workspace. */
import Link from 'next/link';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { ExternalLink, Plus, Settings } from 'lucide-react';
import IntroVideo from '../IntroVideo';
import { Card, EmptyState, Pill, Skeleton, fmtNum } from '../ui';
import { timeAgo } from '@/lib/acqOverview';
import { hostOf } from '@/lib/agents/html';
import type { AgentKind, AssistantConfig, VisibilityConfig } from '@/lib/agents/kinds';
import type { presentAgent } from '@/lib/agents/present';

type Agent = ReturnType<typeof presentAgent> & { lastActivityAt: string | null; score: number | null };
interface Post { id: string; agentId: string; agentName: string; title: string; summary: string; status: string; createdAt: string; publishedAt: string | null }

export const CATEGORY = {
  visibility: { base: '/client-acquisition/visibility', title: 'Visibility Agent', one: 'Visibility Agent', many: 'My Visibility Agents', create: 'Create Visibility Agent' },
  assistant: { base: '/client-acquisition/receptionist', title: 'AI Receptionist', one: 'AI Receptionist', many: 'My Receptionists', create: 'Create AI Receptionist' },
} as const;
const STATUS: Record<string, string> = { active: 'Running', paused: 'Paused', draft: 'Setup' };
const site = (a: Agent) => hostOf(a.config.business.url) || '';
const day = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { dateStyle: 'medium' });

function useJson<T>(url: string) {
  const [data, setData] = useState<T | null>(null); const [failed, setFailed] = useState(false);
  const load = useCallback(() => { setFailed(false); fetch(url, { cache: 'no-store' }).then((r) => (r.ok ? r.json() : Promise.reject())).then(setData).catch(() => setFailed(true)); }, [url]);
  useEffect(() => { load(); }, [load]);
  return { data, failed, load };
}
const useAgents = (kind: AgentKind) => {
  const r = useJson<{ agents: Agent[] }>(`/api/client-acquisition/agents?kind=${kind}`);
  return { list: r.data?.agents ?? null, failed: r.failed, load: r.load };
};

export const CreateButton = ({ kind }: { kind: AgentKind }) => <Link href={`${CATEGORY[kind].base}/agents/new`} className="acq-btn acq-btn-primary"><Plus size={15} /> {CATEGORY[kind].create}</Link>;

function Head({ title, body, kind }: { title: string; body: string; kind: AgentKind }) {
  return (
    <div style={{ paddingTop: 4, display: 'flex', justifyContent: 'space-between', gap: 16, flexWrap: 'wrap', alignItems: 'flex-end' }}>
      <div><h1 className="acq-page-title">{title}</h1><p className="acq-sub" style={{ marginTop: 2, maxWidth: 720 }}>{body}</p></div>
      <CreateButton kind={kind} />
    </div>
  );
}

/** Loading, failed and empty states shared by every page that lists this category's agents. */
function WithAgents({ kind, children }: { kind: AgentKind; children: (list: Agent[]) => ReactNode }) {
  const { list, failed, load } = useAgents(kind);
  if (failed) return <Card><EmptyState title="Couldn't load your agents" action={<button type="button" className="acq-btn" onClick={load}>Try again</button>} /></Card>;
  if (!list) return <Skeleton h={120} />;
  if (!list.length) return <Card><EmptyState title={`No ${CATEGORY[kind].one} in this workspace yet`} body={kind === 'visibility' ? 'Create one to have your website reviewed and see what to fix to be found on Google and AI search.' : 'Create one to answer visitors on your website or Telegram and capture leads. You can create one for each website or business.'} action={<CreateButton kind={kind} />} /></Card>;
  return <>{children(list)}</>;
}

function Figure({ label, value }: { label: string; value: string }) {
  return <div><dt className="acq-faint" style={{ fontSize: 11.5 }}>{label}</dt><dd style={{ margin: 0, fontWeight: 700, fontSize: 14 }}>{value}</dd></div>;
}

function AgentCards({ kind, list }: { kind: AgentKind; list: Agent[] }) {
  return (
    <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
      {list.map((a) => {
        const c = a.kind === 'assistant' ? (a.config as AssistantConfig) : null;
        const channels = c ? [c.channels.web && 'Website chat', c.channels.telegram && a.secrets.telegramToken && 'Telegram'].filter(Boolean).join(', ') : '';
        return (
          <Link key={a.id} href={`${CATEGORY[kind].base}/agents/${a.id}`} className="acq-card acq-card-pad" style={{ display: 'grid', gap: 10, alignContent: 'start', color: 'inherit', textDecoration: 'none' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}><b style={{ flex: 1, minWidth: 0, fontSize: 15 }}>{a.name}</b><Pill label={STATUS[a.status] ?? a.status} /></div>
            <p className="acq-sub" style={{ fontSize: 13 }}>{[c ? a.config.business.name : '', site(a) || 'No website added'].filter(Boolean).join(' · ')}</p>
            {c && <p className="acq-sub" style={{ fontSize: 13 }}>{a.status === 'active' && channels ? `Live on: ${channels}` : channels ? `Not live yet (set for ${channels})` : 'No channel chosen'}</p>}
            <dl style={{ display: 'flex', gap: 18, flexWrap: 'wrap', margin: 0 }}>
              {c ? (<><Figure label="Conversations" value={fmtNum(a.counts.chats ?? 0)} /><Figure label="Leads" value={fmtNum(a.counts.leads ?? 0)} /></>)
                : (<><Figure label="Reviews" value={fmtNum(a.counts.reviews ?? 0)} /><Figure label="Articles published" value={fmtNum(a.counts.posts ?? 0)} />{a.score != null && <Figure label="Latest score" value={`${a.score}/100`} />}</>)}
              <Figure label="Last activity" value={a.lastActivityAt ? timeAgo(a.lastActivityAt) : 'None yet'} />
            </dl>
          </Link>
        );
      })}
    </div>
  );
}

export function AgentList({ kind }: { kind: AgentKind }) {
  return (
    <div className="acq-stack">
      <Head kind={kind} title={CATEGORY[kind].many} body={`The ${kind === 'visibility' ? 'Visibility Agents' : 'AI Receptionists'} of the workspace you have selected.`} />
      <WithAgents kind={kind}>{(list) => <AgentCards kind={kind} list={list} />}</WithAgents>
    </div>
  );
}

export function CategoryOverview({ kind }: { kind: AgentKind }) {
  const vis = kind === 'visibility'; const base = CATEGORY[kind].base;
  const links: Array<[string, string, string]> = vis
    ? [[`${base}/content`, 'Content & Publishing', 'Reviews, articles and where they go'], [`${base}/performance`, 'SEO & GEO Performance', 'Your review scores over time']]
    : [[`/client-acquisition/studio/conversations`, 'Conversations', 'What visitors asked'], ['/crm/conversations', 'CRM conversations', 'The same chats, with your contacts'], [`/client-acquisition/studio/templates`, 'Templates', 'Receptionist, sales, support and more']];
  return (
    <div className="acq-stack">
      <Head kind={kind} title={CATEGORY[kind].title} body={vis
        ? 'Reads your website and tells you what to fix so buyers can find you on Google and AI search. Its reviews are private to you; nothing on your site changes unless you change it.'
        : 'Answers visitors from what you teach it, qualifies them and captures their details. Leads and conversations go into this workspace’s CRM and Inbox.'} />
      <WithAgents kind={kind}>{(list) => {
        const running = list.filter((a) => a.status === 'active').length;
        return (
          <>
            <p className="acq-sub" style={{ fontSize: 13.5 }}>{list.length} {list.length === 1 ? 'agent' : 'agents'}, {running} running</p>
            <AgentCards kind={kind} list={list} />
            <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap' }}>{links.map(([href, title, body]) => <Link key={href} href={href} className="acq-link" title={body}>{title} →</Link>)}</div>
          </>
        );
      }}</WithAgents>
      <IntroVideo id="ai-agents" title="Build your own AI agent" blurb="A short demo: describe the job in plain English and RUNVAX builds the agent." src="/welcome/runvax-create-ai-agent.mp4" poster="/welcome/agent-poster.jpg" />
    </div>
  );
}

export function CategorySettings({ kind }: { kind: AgentKind }) {
  const base = CATEGORY[kind].base;
  return (
    <div className="acq-stack">
      <Head kind={kind} title="Settings" body="Each agent has its own settings. Choose the one to change." />
      <WithAgents kind={kind}>{(list) => (
        <Card>{list.map((a) => (
          <div key={a.id} style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', padding: '8px 0' }}>
            <b style={{ fontSize: 14 }}>{a.name}</b><Pill label={STATUS[a.status] ?? a.status} /><span className="acq-faint" style={{ fontSize: 12 }}>{site(a)}</span>
            <Link href={`${base}/agents/${a.id}?tab=settings`} className="acq-btn acq-btn-sm" style={{ marginLeft: 'auto' }}><Settings size={14} /> Open settings</Link>
          </div>))}
        </Card>
      )}</WithAgents>
    </div>
  );
}

export function VisibilitySources() {
  return (
    <div className="acq-stack">
      <Head kind="visibility" title="Knowledge & Sources" body="What each Visibility Agent works from: your website, your business description and the topics and keywords you gave it." />
      <WithAgents kind="visibility">{(list) => (
        <div style={{ display: 'grid', gap: 12 }}>{list.map((a) => {
          const c = a.config as VisibilityConfig;
          const rows: Array<[string, string]> = [['About', c.business.about], ['Audience', c.business.audience], ['Topics', c.topics.join(', ')], ['Keywords', c.keywords.join(', ')]];
          return (
            <section key={a.id} className="acq-card acq-card-pad" style={{ display: 'grid', gap: 8 }}>
              <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
                <b style={{ fontSize: 15 }}>{a.name}</b>
                {c.business.url ? <a className="acq-link" href={c.business.url} target="_blank" rel="noreferrer">{site(a)} <ExternalLink size={12} style={{ display: 'inline' }} /></a> : <span className="acq-faint">No website added</span>}
                <Link href={`${CATEGORY.visibility.base}/agents/${a.id}?tab=settings`} className="acq-btn acq-btn-sm" style={{ marginLeft: 'auto' }}>Edit</Link>
              </div>
              {rows.map(([l, v]) => <p key={l} style={{ fontSize: 13.5 }}><span className="acq-faint">{l}: </span>{v || 'Not added'}</p>)}
            </section>
          );
        })}</div>
      )}</WithAgents>
    </div>
  );
}

const usePosts = () => useJson<{ posts: Post[] }>('/api/client-acquisition/agents/content');
const POST_STATUS: Record<string, string> = { report: 'Private review', draft: 'Waiting for you', published: 'Published' };

export function VisibilityContent() {
  const { data, failed } = usePosts();
  return (
    <div className="acq-stack">
      <Head kind="visibility" title="Content & Publishing" body="Your agents’ reviews and articles, and the places each agent can publish to." />
      <WithAgents kind="visibility">{(list) => (
        <>
          <Card title="Publishing destinations">{list.map((a) => {
            const d = (a.config as VisibilityConfig).destinations;
            const on = [d.embed && 'Website embed', d.hosted && 'Hosted page', d.rss && 'RSS feed', d.wordpress && 'WordPress', d.webhookUrl && 'Webhook'].filter(Boolean).join(', ');
            return (
              <div key={a.id} style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', padding: '8px 0' }}>
                <b style={{ fontSize: 14 }}>{a.name}</b><span className="acq-sub" style={{ fontSize: 13 }}>{on || 'None chosen'}</span>
                <Link href={`${CATEGORY.visibility.base}/agents/${a.id}?tab=deploy`} className="acq-btn acq-btn-sm" style={{ marginLeft: 'auto' }}>Set up</Link>
              </div>
            );
          })}</Card>
          <Card title="Reviews and articles">
            {failed ? <EmptyState title="Couldn't load them" /> : !data ? <Skeleton h={80} />
              : !data.posts.length ? <EmptyState title="Nothing yet" body="Open an agent and run its first website review." />
              : data.posts.map((p) => (
                <Link key={p.id} href={`${CATEGORY.visibility.base}/agents/${p.agentId}`} style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', padding: '8px 0', color: 'inherit', textDecoration: 'none' }}>
                  <b style={{ fontSize: 14, flex: 1, minWidth: 200 }}>{p.title}</b><span className="acq-faint" style={{ fontSize: 12 }}>{p.agentName} · {day(p.publishedAt ?? p.createdAt)}</span><Pill label={POST_STATUS[p.status] ?? p.status} />
                </Link>))}
          </Card>
        </>
      )}</WithAgents>
    </div>
  );
}

export function VisibilityPerformance() {
  const { data, failed } = usePosts();
  return (
    <div className="acq-stack">
      <Head kind="visibility" title="SEO & GEO Performance" body="The score from each website review, newest first. RUNVAX does not track search rankings or visitor traffic, so none are shown." />
      <WithAgents kind="visibility">{(list) => failed ? <Card><EmptyState title="Couldn't load the scores" /></Card> : !data ? <Skeleton h={120} /> : (
        <div style={{ display: 'grid', gap: 12 }}>{list.map((a) => {
          const reviews = data.posts.filter((p) => p.agentId === a.id && p.status === 'report').map((p) => ({ ...p, score: Number(p.summary.match(/Score (\d+)\/100/)?.[1] ?? NaN) })).filter((p) => Number.isFinite(p.score));
          return (
            <section key={a.id} className="acq-card acq-card-pad" style={{ display: 'grid', gap: 8 }}>
              <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
                <b style={{ fontSize: 15 }}>{a.name}</b><span className="acq-faint" style={{ fontSize: 12 }}>{site(a)}</span>
                <b style={{ marginLeft: 'auto', fontSize: 22, color: '#7e22ce' }}>{reviews.length ? `${reviews[0].score}/100` : '–'}</b>
              </div>
              {!reviews.length ? <p className="acq-sub" style={{ fontSize: 13.5 }}>Not reviewed yet.</p> : reviews.map((r) => <p key={r.id} style={{ fontSize: 13.5 }}><span className="acq-faint">{day(r.createdAt)}: </span>{r.summary}</p>)}
            </section>
          );
        })}</div>
      )}</WithAgents>
    </div>
  );
}
