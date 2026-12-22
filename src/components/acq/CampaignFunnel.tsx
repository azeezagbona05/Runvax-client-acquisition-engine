'use client';

import { useEffect, useState } from 'react';
import { api, useApi } from '@/components/crm/api';
import { Card, Skeleton, fmtNum } from '@/components/acq/ui';
import type { CampaignFunnel as Funnel } from '@/lib/studio/funnel';

interface Setup { links: { agentIds: string[]; automationIds: string[]; visibilityAgentIds: string[] }; page: { slug: string; status: string } | null; forms: Array<{ id: string; name: string; kind: string; status: string }>; agents: Array<{ id: string; name: string; status: string }>; automations: Array<{ id: string; name: string; kind: string; status: string }>; visibility: Array<{ id: string; name: string; status: string }> }
const pct = (v: number | null) => (v === null ? 'Not enough data' : `${(v * 100).toFixed(1)}%`);

/** The journey from visitor to paying customer, and which receptionist and follow-up sequences belong to this campaign. */
export default function CampaignFunnel({ id, range }: { id: string; range: string }) {
  const { data, error, reload } = useApi<Funnel>(`/api/studio/campaigns/${id}/funnel?days=${range}`);
  const setup = useApi<Setup>(`/api/studio/campaigns/${id}/funnel?setup=1`);
  const [agents, setAgents] = useState<string[]>([]); const [autos, setAutos] = useState<string[]>([]); const [vis, setVis] = useState<string[]>([]); const [msg, setMsg] = useState('');
  useEffect(() => { if (setup.data) { setAgents(setup.data.links.agentIds); setAutos(setup.data.links.automationIds); setVis(setup.data.links.visibilityAgentIds); } }, [setup.data]);
  if (error) return <p role="alert" style={{ color: '#b91c1c' }}>{error}</p>;
  if (!data || data.range !== range) return <Skeleton h={160} />;
  const top = Math.max(1, ...data.steps.map((s) => s.count ?? 0));
  const toggle = (list: string[], set: (v: string[]) => void, v: string) => set(list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);
  const save = async () => { setMsg(''); const r = await api(`/api/studio/campaigns/${id}/funnel`, { method: 'PUT', body: { agentIds: agents, automationIds: autos, visibilityAgentIds: vis } }); setMsg(r.ok ? 'Saved.' : r.error); if (r.ok) reload(); };
  const s = setup.data;
  return (
    <Card title="Visitor to paying customer" pad>
      <ol style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 8 }}>
        {data.steps.map((st, i) => (
          <li key={st.key}>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 14 }}><span>{i + 1}. {st.label}</span><strong>{st.count === null ? 'Not set up' : fmtNum(st.count)}</strong></div>
            <div style={{ background: '#f5f3ff', borderRadius: 6, height: 8 }}><div style={{ width: `${st.count === null ? 0 : Math.max(2, (st.count / top) * 100)}%`, background: '#7c3aed', height: 8, borderRadius: 6 }} /></div>
            {st.note && <div className="acq-sub" style={{ fontSize: 11 }}>{st.note}</div>}
          </li>
        ))}
      </ol>
      <p style={{ margin: '12px 0 0', fontSize: 14 }}>
        Enquirers who became customers: <strong>{pct(data.enquiryToCustomer)}</strong>. Visitors who became customers: <strong>{pct(data.visitorToCustomer)}</strong>.
        {data.revenue.byCurrency.length > 0 && <> Won in the CRM: {data.revenue.byCurrency.map((r, i) => <span key={r.currency}>{i > 0 && ' and '}<strong>{r.currency} {r.amount.toLocaleString('en-US')}</strong> ({r.deals} deal{r.deals === 1 ? '' : 's'})</span>)}.</>}
        {data.costPerCustomer !== null && <> Cost per customer: <strong>{data.spendCurrency ?? ''} {data.costPerCustomer.toLocaleString('en-US')}</strong> <span className="acq-sub" style={{ fontSize: 12 }}>(in the currency you entered for ad spend)</span>.</>}
      </p>
      <p className="acq-sub" style={{ fontSize: 12 }}>A step counts only people who reached it after they first enquired through this campaign. {data.revenue.note}</p>
      {data.articles.linked && (
        <p style={{ margin: '8px 0 0', fontSize: 14 }}>From your articles: <strong>{fmtNum(data.articles.visitors)}</strong> visitors, <strong>{fmtNum(data.articles.enquiries)}</strong> enquiries, <strong>{fmtNum(data.articles.customers)}</strong> customers. <span className="acq-sub" style={{ fontSize: 12 }}>Only people who clicked the campaign link at the end of an article are counted. Readers who never clicked cannot be seen.</span></p>
      )}
      {s && (
        <details style={{ marginTop: 10 }}>
          <summary style={{ cursor: 'pointer', fontWeight: 600 }}>What belongs to this campaign</summary>
          <p className="acq-sub" style={{ fontSize: 13 }}>Landing page: {s.page ? `/c/${s.page.slug} (${s.page.status})` : 'none'}. Forms: {s.forms.length ? s.forms.map((f) => `${f.name} (${f.status})`).join(', ') : 'none'}. Leads from these go to your CRM automatically.</p>
          <fieldset style={{ border: 0, padding: 0 }}><legend style={{ fontSize: 13, fontWeight: 600 }}>Receptionists</legend>
            {s.agents.length === 0 && <span className="acq-sub">No receptionist built yet.</span>}
            {s.agents.map((a) => <label key={a.id} style={{ display: 'block', fontSize: 14 }}><input type="checkbox" checked={agents.includes(a.id)} onChange={() => toggle(agents, setAgents, a.id)} /> {a.name} <span className="acq-sub">({a.status})</span></label>)}
          </fieldset>
          <fieldset style={{ border: 0, padding: 0, marginTop: 8 }}><legend style={{ fontSize: 13, fontWeight: 600 }}>Follow-up sequences</legend>
            {s.automations.length === 0 && <span className="acq-sub">No sequences yet.</span>}
            {s.automations.map((a) => <label key={a.id} style={{ display: 'block', fontSize: 14 }}><input type="checkbox" checked={autos.includes(a.id)} onChange={() => toggle(autos, setAutos, a.id)} /> {a.name} <span className="acq-sub">({a.kind}, {a.status})</span></label>)}
          </fieldset>
          <fieldset style={{ border: 0, padding: 0, marginTop: 8 }}><legend style={{ fontSize: 13, fontWeight: 600 }}>Visibility agents</legend>
            <span className="acq-sub" style={{ fontSize: 12 }}>Each published article gets a closing link to this campaign&apos;s landing page (only once that page is published).</span>
            {s.visibility.length === 0 && <span className="acq-sub" style={{ display: 'block' }}>No visibility agent built yet.</span>}
            {s.visibility.map((a) => <label key={a.id} style={{ display: 'block', fontSize: 14 }}><input type="checkbox" checked={vis.includes(a.id)} onChange={() => toggle(vis, setVis, a.id)} /> {a.name} <span className="acq-sub">({a.status})</span></label>)}
          </fieldset>
          <button type="button" className="acq-btn" onClick={save} style={{ marginTop: 8 }}>Save</button> {msg && <span role="status" className="acq-sub">{msg}</span>}
        </details>
      )}
    </Card>
  );
}
