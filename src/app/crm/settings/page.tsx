'use client';
import Link from 'next/link';
import { useState } from 'react';
import { api, useApi } from '@/components/crm/api';
import { Title } from '@/components/crm/parts';
import { Card } from '@/components/acq/ui';

/** One place to find every setting the CRM actually has. Each line opens the screen that changes it; role limits are enforced there and by the server. */
type Level = 'manager' | 'admin';
/** [name, what it does, screen, who can change it]. Lines a person cannot use are not shown; the server enforces the same limits. */
const GROUPS: { title: string; items: [string, string, string, Level?][] }[] = [
  { title: 'Your business', items: [['Business type and wording', 'Your words, country code, status and source names, and a suggested setup', '/crm/config/business', 'manager'], ['Who gets new enquiries', 'Assign them to one person or share them out', '/crm/config/business', 'manager'], ['Services', 'What customers can book, and how long it takes', '/crm/config/services'], ['Staff, availability and booking rules', 'Hours, holidays, locations, approval, reminders and calendar sync', '/crm/availability']] },
  { title: 'Your records', items: [['Pipelines and stages', 'The steps a sale goes through, and the currency', '/crm/config/pipelines', 'manager'], ['Custom fields', 'Extra details and contact types', '/crm/config/fields', 'admin'], ['Tags', 'Rename, join or remove contact labels', '/crm/config/records', 'manager'], ['Report sections', 'Which figures your reports show', '/crm/reports', 'manager']] },
  { title: 'Automation', items: [['AI follow-ups', 'When customers are followed up, and what needs your approval', '/crm/follow-ups'], ['Email automations', 'Emails sent when something happens', '/crm/automations']] },
  { title: 'Your data', items: [['Import and export leads', 'Bring in or download a spreadsheet', '/crm/leads'], ['Import and export contacts', 'Bring in or download a spreadsheet', '/crm/contacts'], ['Duplicate records', 'Merge people who appear twice', '/crm/duplicates'], ['Archived contacts', 'See and restore people you removed', '/crm/contacts?view=archived', 'manager']] },
];

export default function CrmSettings() {
  const [busy, setBusy] = useState(false), [msg, setMsg] = useState('');
  const { data: me } = useApi<{ canManage: boolean; canAdmin: boolean }>('/api/crm-core/setup');
  const may = (level?: Level) => !level || (level === 'admin' ? me?.canAdmin : me?.canManage);
  const bring = async () => {
    setBusy(true); setMsg('');
    const r = await api<{ replies: number; companies: number }>('/api/crm-core/import-existing', { method: 'POST' });
    setBusy(false); setMsg(r.ok ? `Added ${r.j.replies} campaign ${r.j.replies === 1 ? 'reply' : 'replies'} and ${r.j.companies} ${r.j.companies === 1 ? 'company' : 'companies'}. Anything already in the CRM was left as it was.` : r.error);
  };
  return (
    <>
      <Title title="CRM settings" sub="Set the CRM up around how your business works." />
      <div style={{ display: 'grid', gap: 16, gridTemplateColumns: 'repeat(auto-fit, minmax(min(360px, 100%), 1fr))' }}>
        {GROUPS.map((g) => (
          <Card key={g.title} title={g.title}>
            <ul className="crm-list">{g.items.filter(([, , , level]) => may(level)).map(([label, hint, href]) => (
              <li key={label} className="crm-row"><div className="grow"><div style={{ fontWeight: 600 }}>{label}</div><div className="acq-sub" style={{ fontSize: 13, whiteSpace: 'normal' }}>{hint}</div></div><Link className="acq-btn acq-btn-sm" href={href}>Open</Link></li>))}</ul>
          </Card>
        ))}
        {me?.canManage && <Card title="Bring in earlier records">
          <p className="acq-sub" style={{ marginBottom: 10 }}>Add past campaign replies and outcomes as contacts, and saved prospects as companies. New ones arrive by themselves. Nothing is emailed.</p>
          <button type="button" className="acq-btn acq-btn-sm" disabled={busy} onClick={() => void bring()}>{busy ? 'Working…' : 'Bring them in'}</button>
          {msg && <p role="status" className="acq-sub" style={{ marginTop: 8 }}>{msg}</p>}
        </Card>}
      </div>
    </>
  );
}
