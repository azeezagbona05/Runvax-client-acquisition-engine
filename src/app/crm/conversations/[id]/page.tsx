'use client';
import WaMediaSender from '@/components/acq/channels/WaMediaSender';
import WaTemplateSender from '@/components/acq/channels/WaTemplateSender';
import Link from 'next/link';
import { useState } from 'react';
import { ArrowLeft, Paperclip } from 'lucide-react';
import { useChatScreen } from '@/components/crm/useChatScreen';
import { useParams } from 'next/navigation';
import { api, useApi, useMembers, when } from '@/components/crm/api';
import { Err, Pill, Title, sourceLabel, statusLabel, statusTone } from '@/components/crm/parts';
import { Card, Skeleton } from '@/components/acq/ui';
import { ApptRows, ConvRows, words, type Appt, type Conv } from '@/components/crm/History';
import Deals, { type Deal } from '@/components/crm/Deals';
import Suggestions, { type Suggestion } from '@/components/crm/Suggestions';
import Qualification, { type LeadFit } from '@/components/crm/Qualification';
import { AddTask, TaskRows, type Task } from '@/components/crm/TaskList';

interface Detail {
  whatsapp?: { number: { display: string; verifiedName: string | null; connected: boolean }; person: { phone: string; name: string }; window: { open: boolean; closesAt: string | null }; lastOutbound: string | null; files: { id: string; direction: 'customer' | 'staff'; at: string; kind: string; filename: string | null; mime: string }[]; undelivered: { at: string; reason: string | null }[] } | null;
  telegram?: { bot: { name: string; username: string | null; connected: boolean }; person: { username: string | null; name: string; blocked: boolean } | null; undelivered: { at: string; reason: string | null }[] } | null;
  conversation: { id: string; visitorLabel: string | null; status: string; channel: string; agentName: string | null; assigneeId: string | null; takeoverBy: string | null; handoffAt: string | null; summary: string | null; summaryAt: string | null; lastMessageAt: string };
  messages: { r: 'v' | 'a' | 's'; t: string; at: number; by?: string; via?: 'app' }[]; earlierMessages: number; visitor: Record<string, string | undefined>; summaryStale: boolean; answers: LeadFit['answers']; fit: LeadFit['fit'];
  followUps: { id: string; status: string; nextAt: string | null; automation: { name: string } }[]; earlierChats: Conv[]; opportunities: Deal[]; suggestions: Suggestion[];
  notes: { id: string; body: string; authorId: string; createdAt: string }[]; appointments: Appt[]; tasks: Task[];
  contact: { id: string; name: string | null; email: string | null; phone: string | null; status: string } | null;
  lead: { id: string; status: string; qualification: string; priority: string; service: string | null; source: string; nextAction: string | null } | null;
}

export default function ConversationPage() {
  const { id } = useParams<{ id: string }>();
  const [all, setAll] = useState(false);
  const { data, error, reload } = useApi<Detail>(`/api/crm-core/conversations/${id}${all ? '?all=1' : ''}`);
  const { members, name } = useMembers();
  const [text, setText] = useState(''); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false); const [note, setNote] = useState(''); const [staffNote, setStaffNote] = useState('');
  const act = async (body: Record<string, unknown>) => { setBusy(true); const r = await api(`/api/crm-core/conversations/${id}`, { method: 'PATCH', body }); setBusy(false); if (!r.ok) setErr(r.error); else { setErr(''); reload(); } };
  const summarise = async () => { setBusy(true); const r = await api<{ source: string }>(`/api/crm-core/conversations/${id}`, { method: 'PATCH', body: { action: 'summarise' } }); setBusy(false); if (r.ok) { setNote(r.j.source === 'ai' ? '' : 'Written from the conversation data (AI summaries are not available right now).'); setErr(''); reload(); } else setErr(r.error); };
  const send = async () => { setBusy(true); const r = await api<{ delivered: string }>(`/api/crm-core/conversations/${id}/reply`, { method: 'POST', body: { text } }); setBusy(false); if (r.ok) { setText(''); setErr(''); setNote(r.j.delivered === 'queued' ? 'Saved. The visitor sees it the next time their chat window checks (every few seconds while it is open).' : `Sent on ${data?.whatsapp ? 'WhatsApp' : 'Telegram'}.`); reload(); } else setErr(r.error); };
  const judge = async (qualification: string) => { const r = await api(`/api/crm-core/leads/${data!.lead!.id}`, { method: 'PATCH', body: { qualification } }); setErr(r.ok ? '' : r.error); reload(); };
  const addNote = async () => { const r = await api(`/api/crm-core/conversations/${id}`, { method: 'PATCH', body: { action: 'note', text: staffNote } }); if (r.ok) { setStaffNote(''); setErr(''); reload(); } else setErr(r.error); };
  // Phones show this as a full-screen chat: the messages, or (behind "Details") everything about the customer.
  const [view, setView] = useState<'chat' | 'details'>('chat'); const [attach, setAttach] = useState(false);
  const { screen, list } = useChatScreen(data ? data.earlierMessages + data.messages.length : 0, `${view}${attach}`);
  if (!data) return error ? <Err msg={error} /> : <Skeleton h={200} />;
  const c = data.conversation, v = data.visitor, open = c.status === 'open';
  const who = data.contact?.name || v.name || v.email || v.phone || c.visitorLabel || 'Anonymous visitor';
  const pill = c.status === 'resolved' ? <Pill tone="acq-pill-gray">Resolved</Pill> : c.takeoverBy ? <Pill tone="acq-pill-blue">With {c.takeoverBy === 'whatsapp-app' ? 'the WhatsApp Business app' : name(c.takeoverBy)}</Pill> : c.handoffAt ? <Pill tone="acq-pill-red">Needs a person</Pill> : <Pill tone="acq-pill-green">AI handling</Pill>;
  const channel = c.channel === 'telegram' ? 'Telegram' : c.channel === 'whatsapp' ? 'WhatsApp' : 'Website chat';
  return (
    <div className="crm-chat" data-view={view} ref={screen}>
      <header className="crm-chat-head">
        <Link href="/crm/conversations" className="acq-icon-btn" aria-label="Back to conversations"><ArrowLeft size={20} /></Link>
        <div className="crm-chat-who"><b>{who}</b><span>{channel} {pill}</span></div>
        <button type="button" className="acq-btn acq-btn-sm" aria-pressed={view === 'details'} onClick={() => setView(view === 'chat' ? 'details' : 'chat')}>{view === 'chat' ? 'Details' : 'Chat'}</button>
      </header>
      <div className="crm-chat-title"><Title title={who} sub={`${c.agentName ?? 'Receptionist'} · ${c.channel === 'telegram' ? 'Telegram' : c.channel === 'whatsapp' ? 'WhatsApp' : 'Website chat'} · last message ${when(c.lastMessageAt)}`} right={<Link className="acq-btn" href="/crm/conversations">← Conversations</Link>} /></div>
      <Err msg={err} />{note && <div className="crm-ok">{note}</div>}
      <div className="crm-chat-body">
      <div className="crm-chat-info">
      {data.whatsapp && (
        <div className="acq-faint" style={{ marginBottom: 12, fontSize: 13 }}>
          WhatsApp · {data.whatsapp.person.name ? `${data.whatsapp.person.name} (${data.whatsapp.person.phone})` : data.whatsapp.person.phone} · via {data.whatsapp.number.display}{data.whatsapp.number.connected ? '' : ' (not connected)'}
          {data.whatsapp.window.open
            ? <span> · You can reply until {when(data.whatsapp.window.closesAt)}.</span>
            : <span style={{ color: '#b45309' }}> · The 24-hour reply window has closed: WhatsApp only accepts a new message after the customer writes again.</span>}
          {data.whatsapp.lastOutbound === 'failed' && <span style={{ color: '#b91c1c' }}> · The last message could not be delivered.</span>}
          {data.whatsapp.undelivered.length > 0 && <span style={{ color: '#b91c1c' }}> · {data.whatsapp.undelivered.length === 1 ? '1 message' : `${data.whatsapp.undelivered.length} messages`} could not be delivered to WhatsApp.</span>}
        </div>
      )}
      {data.whatsapp && data.whatsapp.files.length > 0 && (
        <div className="acq-faint" style={{ marginBottom: 12, fontSize: 13 }}>
          <strong>Files</strong>{' '}
          {data.whatsapp.files.map((f) => (
            <span key={f.id} style={{ marginRight: 12 }}>{f.direction === 'customer' ? 'Customer sent' : 'You sent'} {f.kind}{f.filename ? ` “${f.filename}”` : ''} · {when(f.at)} · <a href={`/api/crm-core/conversations/${id}/media/${f.id}`} target="_blank" rel="noopener noreferrer">{['image'].includes(f.kind) ? 'Open' : 'Download'}</a></span>
          ))}
        </div>
      )}
      {data.telegram && (
        <div className="acq-faint" style={{ marginBottom: 12, fontSize: 13 }}>
          Telegram{data.telegram.person ? ` · ${data.telegram.person.name || 'Unnamed'}${data.telegram.person.username ? ` (@${data.telegram.person.username})` : ''}` : ''} · via {data.telegram.bot.username ? `@${data.telegram.bot.username}` : data.telegram.bot.name}{data.telegram.bot.connected ? '' : ' (disconnected)'}
          {data.telegram.person?.blocked && <span style={{ color: '#b91c1c' }}> · This person has blocked the bot: replies cannot be delivered.</span>}
          {data.telegram.undelivered.length > 0 && <span style={{ color: '#b91c1c' }}> · {data.telegram.undelivered.length === 1 ? '1 reply' : `${data.telegram.undelivered.length} replies`} could not be delivered to Telegram.</span>}
        </div>
      )}
      </div>
      <div className="crm-chat-grid">
        <Card className="crm-chat-card" title="Conversation" right={<span style={{ display: 'inline-flex', gap: 6 }}>{pill}</span>}>
          <div className="crm-msgs" ref={list}>
            {data.earlierMessages > 0 && <button type="button" className="acq-btn acq-btn-sm" onClick={() => setAll(true)} style={{ justifySelf: 'center' }}>Show {data.earlierMessages} earlier message{data.earlierMessages === 1 ? '' : 's'}</button>}
            {data.messages.map((m, i) => (
              <div key={i} style={{ justifySelf: m.r === 'v' ? 'start' : 'end', maxWidth: '85%', padding: '8px 12px', borderRadius: 12, background: m.r === 'v' ? '#f1f5f9' : m.r === 's' ? '#dbeafe' : 'var(--brand-faint)', whiteSpace: 'pre-wrap' }}>
                <div className="acq-faint" style={{ fontSize: 11.5 }}>{m.r === 'v' ? 'Customer' : m.r === 's' ? `Staff${m.via === 'app' ? ' · WhatsApp Business app' : m.by ? ` · ${name(m.by)}` : ''}` : 'AI Receptionist'} · {m.at ? when(new Date(m.at).toISOString()) : ''}</div>{m.t}
              </div>))}
          </div>
          {open && (
            <div className="crm-form crm-composer" style={{ maxWidth: 'none' }}>
              {!c.takeoverBy && <p className="acq-faint crm-composer-hint" style={{ fontSize: 12.5 }}>Sending a reply takes the conversation over: the AI stops answering until you hand it back.</p>}
              {data.whatsapp && !data.whatsapp.window.open && <p className="crm-composer-warn">The 24-hour reply window has closed. Use Attach to send an approved template.</p>}
              {data.telegram?.person?.blocked && <p className="crm-composer-warn">This person has blocked the bot: replies cannot be delivered.</p>}
              <textarea className="acq-input" aria-label="Reply to the customer" rows={2} placeholder="Write a reply…" value={text} onChange={(e) => { setText(e.target.value); setNote(''); }} style={{ height: 'auto', padding: 8 }} maxLength={1000} />
              {data.whatsapp && <div className={`crm-composer-extra${attach ? ' open' : ''}`}>
              {data.whatsapp.window.open && <WaMediaSender conversationId={id} onSent={(m) => { setNote(m); setErr(''); reload(); }} />}
              {data.whatsapp && <WaTemplateSender conversationId={id} windowOpen={data.whatsapp.window.open} onSent={(m) => { setNote(m); setErr(''); reload(); }} />}
              </div>}
              <div className="crm-composer-actions">
                <button className="acq-btn acq-btn-primary crm-send" disabled={busy || !text.trim()} onClick={send}>Send<span className="crm-send-more"> reply</span></button>
                {data.whatsapp && <button type="button" className="acq-btn crm-attach" aria-expanded={attach} onClick={() => setAttach((x) => !x)}><Paperclip size={16} aria-hidden="true" /> Attach</button>}
                {!c.takeoverBy ? <button className="acq-btn" disabled={busy} onClick={() => void act({ action: 'takeover' })}>Take over</button> : <button className="acq-btn" disabled={busy} onClick={() => void act({ action: 'release' })}>Hand back to AI</button>}
                <button className="acq-btn" disabled={busy} onClick={() => void act({ action: 'resolve' })}>Mark resolved</button>
              </div>
            </div>)}
          {!open && <button className="acq-btn" disabled={busy} onClick={() => void act({ action: 'reopen' })}>Reopen conversation</button>}
        </Card>
        <div className="crm-chat-side">
          {data.contact && <Suggestions rows={data.suggestions} contactId={data.contact.id} members={members} name={name} done={reload} />}
          <Card title="Team notes">
            {data.notes.length > 0 && <ul className="crm-list" style={{ marginBottom: 8 }}>{data.notes.map((n) => <li key={n.id} style={{ padding: '6px 0' }}><div className="acq-faint" style={{ fontSize: 12 }}>{name(n.authorId)} · {when(n.createdAt)}</div><div style={{ whiteSpace: 'pre-wrap' }}>{n.body}</div></li>)}</ul>}
            <textarea className="acq-input" aria-label="Team note" rows={2} placeholder="Only your team sees this" value={staffNote} onChange={(e) => setStaffNote(e.target.value)} style={{ width: '100%', height: 'auto', padding: 8 }} maxLength={2000} />
            <button type="button" className="acq-btn acq-btn-sm" disabled={!staffNote.trim()} onClick={() => void addNote()} style={{ marginTop: 6 }}>Add note</button>
          </Card>
          <Card title="Summary" right={<button className="acq-btn" disabled={busy} onClick={summarise}>{c.summary ? 'Refresh' : 'Summarise'}</button>}>
            {c.summary ? <><p>{c.summary}</p><p className="acq-faint" style={{ fontSize: 12 }}>{data.summaryStale ? 'The conversation has moved on since this summary. ' : ''}Written {when(c.summaryAt)}</p></> : <p className="acq-sub">No summary yet.</p>}
          </Card>
          <Card title="Customer">
            {data.contact ? <p><Link href={`/crm/contacts/${data.contact.id}`} style={{ fontWeight: 600, textDecoration: 'underline' }}>{data.contact.name || data.contact.email || data.contact.phone}</Link><br /><span className="acq-faint">{[data.contact.email, data.contact.phone].filter(Boolean).join(' · ')}</span></p> : <p className="acq-sub">Not linked to a contact yet. It is linked as soon as the visitor shares an email or phone number.</p>}
            <h4 style={{ margin: '10px 0 4px', fontSize: 12.5 }} className="acq-faint">What the receptionist picked up</h4>
            {Object.entries({ Name: v.name, Email: v.email, Phone: v.phone, Company: v.company, 'Looking for': v.need, 'Order number': v.order }).filter(([, x]) => x).map(([k, x]) => <div key={k} style={{ fontSize: 13.5 }}><span className="acq-faint">{k}:</span> {x}</div>)}
            {!Object.values(v).some(Boolean) && <p className="acq-sub">Nothing yet.</p>}
          </Card>
          {data.lead && <Card title="Enquiry"><div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}><Pill tone={statusTone(data.lead.status)}>{statusLabel(data.lead.status)}</Pill><Pill>{sourceLabel(data.lead.source)}</Pill></div>{data.lead.service && <p style={{ marginTop: 8 }}>Interested in: <b>{data.lead.service}</b></p>}<Qualification lead={{ ...data.lead, answers: data.answers, fit: data.fit }} save={(q) => void judge(q)} /></Card>}
          {!data.lead && data.answers.length > 0 && <Card title="Their answers"><dl style={{ margin: 0, fontSize: 13 }}>{data.answers.map((x) => <div key={x.q} style={{ marginBottom: 4 }}><dt className="acq-faint">{x.q}</dt><dd style={{ margin: 0 }}>{x.a}</dd></div>)}</dl></Card>}
          {data.contact && <Card title="Appointments and tasks">
            {data.appointments.length > 0 ? <ApptRows rows={data.appointments} /> : <p className="acq-sub">No appointments yet.</p>}
            {data.tasks.length > 0 && <TaskRows tasks={data.tasks} name={name} onChange={reload} onError={setErr} />}
            <AddTask source="conversation" contactId={data.contact.id} members={members} name={name} done={reload} />
          </Card>}
          {data.contact && data.opportunities.length > 0 && <Deals rows={data.opportunities} />}
          {data.followUps.length > 0 && <Card title="Follow-ups running"><ul className="crm-list">{data.followUps.map((f) => <li key={f.id} className="crm-row"><div className="grow"><div style={{ fontWeight: 600 }}>{f.automation.name}</div>{f.nextAt && f.status === 'active' && <div className="acq-sub" style={{ fontSize: 13 }}>Next {when(f.nextAt)}</div>}</div><Pill tone="acq-pill-gray">{f.status === 'active' ? 'Running' : words(f.status)}</Pill></li>)}</ul></Card>}
          {data.earlierChats.length > 0 && <Card title="Other conversations"><ConvRows rows={data.earlierChats} /></Card>}
          <Card title="Handling">
            <label className="crm-form" style={{ maxWidth: 'none' }}><span className="acq-faint" style={{ fontSize: 12.5 }}>Assigned to</span>
              <select className="acq-input" value={c.assigneeId ?? ''} onChange={(e) => void act({ action: 'assign', assigneeId: e.target.value || null })}><option value="">Unassigned</option>{members.map((m) => <option key={m.userId} value={m.userId}>{name(m.userId)}</option>)}</select></label>
          </Card>
        </div>
      </div>
      </div>
    </div>
  );
}
