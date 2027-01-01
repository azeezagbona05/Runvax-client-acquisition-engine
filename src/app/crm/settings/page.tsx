'use client';
import Link from 'next/link';
import { useState } from 'react';
import { api, useApi } from '@/components/crm/api';
import { Title } from '@/components/crm/parts';
import { GuideAgain } from '@/components/crm/FirstCustomer';
import { useSalesOn } from '@/components/crm/sales/Flag';
import { Card } from '@/components/acq/ui';

/** One place to find every setting the CRM actually has. Each line opens the screen that changes it; role limits are enforced there and by the server. */
type Level = 'manager' | 'admin';
/** [name, what it does, screen, who can change it]. Lines a person cannot use are not shown; the server enforces the same limits. */
const GROUPS: { title: string; items: [string, string, string, Level?][] }[] = [
  { title: 'Your business', items: [['Business type and wording', 'Your words, country code, status and source names, and a suggested setup', '/crm/config/business', 'manager'], ['Who gets new enquiries', 'Assign them to one person or share them out', '/crm/config/business', 'manager'], ['Services', 'What customers can book, and how long it takes', '/crm/config/services'], ['Staff, availability and booking rules', 'Hours, holidays, locations, approval, reminders and calendar sync', '/crm/availability']] },
  { title: 'Your records', items: [['Pipelines and stages', 'The steps a sale goes through, and the currency', '/crm/config/pipelines', 'manager'], ['Custom fields', 'Extra details and contact types', '/crm/config/fields', 'admin'], ['Tags', 'Rename, join or remove contact labels', '/crm/config/records', 'manager'], ['Report sections', 'Which figures your reports show', '/crm/reports', 'manager']] },
  { title: 'Sales and customers', items: [['Sales & documents', 'Your logo and details on invoices, numbering, tax, and how customers pay', '/crm/config/documents', 'admin'], ['Team and roles', 'Invite people and choose what each may see and do', '/crm/team', 'manager'], ['Commission', 'How salespeople earn, and what is waiting for approval', '/crm/commission', 'manager'], ['Units and categories', 'What you sell by, and how products are grouped', '/crm/products', 'manager']] },
  { title: 'Automation', items: [['AI follow-ups', 'When customers are followed up, and what needs your approval', '/crm/follow-ups'], ['Email automations', 'Emails sent when something happens', '/crm/automations']] },
  { title: 'Your data', items: [['Import and export leads', 'Bring in or download a spreadsheet', '/crm/leads'], ['Import and export contacts', 'Bring in or download a spreadsheet', '/crm/contacts'], ['Duplicate records', 'Merge people who appear twice', '/crm/duplicates'], ['Archived contacts', 'See and restore people you removed', '/crm/contacts?view=archived', 'manager'], ['Erasing customers', 'Remove a customer for good, and what happens to archived ones', '/crm/config/erasing', 'manager']] },
];

export default function CrmSettings() {
  const [busy, setBusy] = useState(false), [msg, setMsg] = useState('');
  const { data: me } = useApi<{ canManage: boolean; canAdmin: boolean }>('/api/crm-core/setup');
  const salesOn = useSalesOn();
  const may = (level?: Level) => !level || (level === 'admin' ? me?.canAdmin : me?.canManage);
  const [held, setHeld] = useState(0);
  const bring = async (includeHeld = false) => {
    setBusy(true); setMsg('');
    const r = await api<{ replies: number; companies: number; written: { notes: number; tasks: number; unmatched: number; held: number; more: boolean } }>('/api/crm-core/import-existing', { method: 'POST', body: { includeHeld } });
    setBusy(false);
    if (!r.ok) return setMsg(r.error);
    const n = (x: number, one: string, many: string) => `${x} ${x === 1 ? one : many}`, w = r.j.written;
    setHeld(w.held);
    setMsg([
      `Added ${n(r.j.replies, 'campaign reply', 'campaign replies')}, ${n(r.j.companies, 'company', 'companies')}, ${n(w.notes, 'note', 'notes')} and ${n(w.tasks, 'task', 'tasks')}. Anything already in the CRM was left as it was.`,
      w.unmatched ? `${n(w.unmatched, 'note or task is', 'notes and tasks are')} about people who are not in the CRM, and stay on the campaign contact.` : '',
      w.more ? 'There is more to bring in: press the button again.' : '',
    ].filter(Boolean).join(' '));
  };
  return (
    <>
      <Title title="CRM settings" sub="Set the CRM up around how your business works." />
      <div style={{ display: 'grid', gap: 16, gridTemplateColumns: 'repeat(auto-fit, minmax(min(360px, 100%), 1fr))' }}>
        {GROUPS.filter((g) => salesOn || g.title !== 'Sales and customers').map((g) => (
          <Card key={g.title} title={g.title}>
            <ul className="crm-list">{g.items.filter(([, , , level]) => may(level)).map(([label, hint, href]) => (
              <li key={label} className="crm-row"><div className="grow"><div style={{ fontWeight: 600 }}>{label}</div><div className="acq-sub" style={{ fontSize: 13, whiteSpace: 'normal' }}>{hint}</div></div><Link className="acq-btn acq-btn-sm" href={href}>Open</Link></li>))}</ul>
          </Card>
        ))}
        {me?.canManage && <GuideAgain />}
        {me?.canManage && <Card title="Bring in earlier records">
          <p className="acq-sub" style={{ marginBottom: 10 }}>Add past campaign replies and outcomes as contacts, saved prospects as companies, and the notes and tasks your team wrote on campaign contacts. New ones arrive by themselves. The originals are kept, and nothing is emailed.</p>
          <button type="button" className="acq-btn acq-btn-sm" disabled={busy} onClick={() => void bring()}>{busy ? 'Working…' : 'Bring them in'}</button>
          {msg && <p role="status" className="acq-sub" style={{ marginTop: 8 }}>{msg}</p>}
          {held > 0 && <div style={{ marginTop: 10, display: 'grid', gap: 8 }}>
            <p className="acq-sub">{held} {held === 1 ? 'note or task was' : 'notes and tasks were'} left where {held === 1 ? 'it is' : 'they are'}, because somebody else looks after {held === 1 ? 'that customer' : 'those customers'} in the CRM and would be able to read {held === 1 ? 'it' : 'them'}.</p>
            <div><button type="button" className="acq-btn acq-btn-sm" disabled={busy} onClick={() => void bring(true)}>Bring {held === 1 ? 'it' : 'those'} in too</button></div>
          </div>}
        </Card>}
      </div>
    </>
  );
}
