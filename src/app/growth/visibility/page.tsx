'use client';

import { useState } from 'react';
import { Header, Notice, Stat, Table, TableMissing, inputStyle, pct, useAction, useAdminData } from '@/components/growth/ui';
import type { CheckRow, perPrompt, shareOfVoice } from '@/lib/growth/aiShared';

interface Data {
  readiness: { robotsStatus: number; bots: Array<{ bot: string; allowed: boolean | null }>; llms: { status: number; bytes: number } };
  data: null | { prompts: Array<{ id: string; text: string; active: boolean }>; results: Array<Omit<ReturnType<typeof perPrompt>[number], 'latest'> & { latest: (CheckRow & { answer: string }) | null }>; latest: ReturnType<typeof shareOfVoice>; overall: ReturnType<typeof shareOfVoice>; lastRunAt: string | null };
  tableMissing: boolean; model: string; openai: boolean;
}

export default function AiVisibilityPage() {
  const { data, error, loading, reload } = useAdminData<Data>('/api/growth/visibility');
  const { busy, msg, act } = useAction('/api/growth/visibility', reload);
  const [text, setText] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const d = data?.data;
  const shown = d?.results.find((r) => r.prompt === open);

  return (
    <div className="gc-page">
      <Header title="AI Search Visibility" right={<button type="button" className="gc-btn" disabled={!!busy || !data?.openai || !d} onClick={() => void act('run', { action: 'run' })}>{busy === 'run' ? 'Asking… up to a minute' : 'Run check now'}</button>}>
        Whether an AI model names RUNVAX when asked the questions your customers ask.
      </Header>
      {error && <Notice>{error}</Notice>}
      {msg && <Notice>{msg}</Notice>}
      {!data && loading && <p className="gc-muted" style={{ marginTop: 16 }}>Loading…</p>}
      {data && <>
        <Notice>Each question goes to <code>{data.model}</code> with <b>no web access</b>. It shows what the model already knows, which lags months behind. It is not what ChatGPT, Perplexity or Google AI Overviews show when they search the web. Use it to watch the trend, and see real AI-referred visitors on <a className="gc-link" href="/growth/traffic">Organic Traffic</a>.</Notice>
        {data.tableMissing && <TableMissing />}
        {!data.openai && <Notice><code>OPENAI_API_KEY</code> is not set, so no checks can run.</Notice>}

        {d && <>
          <div className="gc-grid" style={{ marginTop: 16 }}>
            <Stat label="Named in the last run" value={d.latest.mentionRate === null ? '–' : pct(d.latest.mentionRate, 0)} note={d.latest.total ? `of ${d.latest.total} answers` : 'No run yet'} />
            <Stat label="Named, last 90 days" value={d.overall.mentionRate === null ? '–' : pct(d.overall.mentionRate, 0)} note={`${d.overall.total} answers`} />
            <Stat label="Last run" value={<span style={{ fontSize: 16 }}>{d.lastRunAt ? d.lastRunAt.slice(0, 10) : 'Never'}</span>} />
          </div>
          <h2 className="gc-h2">Questions</h2>
          <form onSubmit={(e) => { e.preventDefault(); void act('add', { action: 'add', text }).then((r) => { if (r) setText(''); }); }} style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 10 }}>
            <input aria-label="New question" value={text} onChange={(e) => setText(e.target.value)} placeholder="Add a question a customer would ask an AI" style={{ ...inputStyle, flex: 1, minWidth: 260 }} />
            <button type="submit" className="gc-btn" disabled={!!busy || text.trim().length < 8}>Add</button>
          </form>
          <div className="gc-card">
            <Table head={['Question', 'Named (last checks)', 'Ask it', '']} empty="No questions." rows={d.results.map((r) => {
              const p = d.prompts.find((x) => x.text === r.prompt)!;
              return [
                <button key="q" type="button" className="gc-link" style={{ textAlign: 'left' }} onClick={() => setOpen(open === r.prompt ? null : r.prompt)}>{r.prompt}</button>,
                r.of ? `${r.mentionedOf} of ${r.of}` : 'Not checked',
                <input key="c" type="checkbox" aria-label={`Include: ${r.prompt}`} checked={p.active} disabled={!!busy} onChange={(e) => void act('toggle', { action: 'toggle', id: p.id, active: e.target.checked })} />,
                <button key="r" type="button" className="gc-btn" disabled={!!busy} onClick={() => { if (confirm('Remove this question?')) void act('remove', { action: 'remove', id: p.id }); }}>Remove</button>,
              ];
            })} />
          </div>
          {shown && <div className="gc-card" style={{ marginTop: 12 }}>
            <div className="gc-label">Latest answer to “{shown.prompt}”</div>
            {shown.latest ? <><p className="gc-muted" style={{ margin: '4px 0 8px' }}>{String(shown.latest.createdAt).slice(0, 10)} · brands named: {shown.latest.brands.join(', ') || 'none'}</p><p style={{ fontSize: 13, whiteSpace: 'pre-wrap' }}>{shown.latest.answer}</p></> : <p className="gc-muted">Not checked yet.</p>}
          </div>}
          <h2 className="gc-h2">Who the answers name (last 90 days)</h2>
          <div className="gc-card"><Table head={['Brand', 'Answers', 'Share']} empty="Run a check to see this." rows={d.overall.brands.map((b) => [b.brand === 'RUNVAX' ? <b key="b">{b.brand}</b> : b.brand, b.answers, pct(b.share, 0)])} /></div>
        </>}

        <h2 className="gc-h2">Can AI crawlers read the site?</h2>
        <div className="gc-two">
          <div className="gc-card"><div className="gc-label">robots.txt {data.readiness.robotsStatus === 200 ? '' : `(could not be read: ${data.readiness.robotsStatus || 'unreachable'})`}</div><Table head={['Crawler', 'May read the home page']} empty="" rows={data.readiness.bots.map((b) => [b.bot, b.allowed === null ? '–' : b.allowed ? 'Yes' : <b key="n" style={{ color: '#b91c1c' }}>No</b>])} /></div>
          <div className="gc-card"><div className="gc-label">llms.txt</div><p style={{ marginTop: 6 }}>{data.readiness.llms.status === 200 ? `Published (${Math.round(data.readiness.llms.bytes / 1024)} KB).` : `Not found (status ${data.readiness.llms.status || 'unreachable'}).`}</p></div>
        </div>
      </>}
    </div>
  );
}
