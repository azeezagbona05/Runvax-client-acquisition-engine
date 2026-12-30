'use client';
import Link from 'next/link';
import { useState } from 'react';
import { money } from '@/components/crm/money';
import { useApi } from '@/components/crm/api';
import { Err, Title } from '@/components/crm/parts';
import { Card, Skeleton } from '@/components/acq/ui';

interface Act { from: string; to: string; appointmentsBooked: number; salesWon: number; salesValue: { currency: string; value: number }[]; days: number; conversations: number; leadsCaptured: number; withContactDetails: number; captureRate: number | null; handedToPeople: number; handoffRate: number | null; resolved: number; open: number; aiReplies: number; staffReplies: number; byChannel: Record<string, number>; series: { day: string; count: number }[] }

export default function Receptionist() {
  const [days, setDays] = useState(30);
  const { data: d, error } = useApi<Act>(`/api/crm-core/receptionist?days=${days}`);
  const stat = (label: string, v: string | number | null, metric?: string) => <div className="crm-stat" key={label}><b>{v === null ? '—' : v}</b><span>{metric && d ? <Link href={`/crm/reports/records?metric=${metric}&from=${d.from}&to=${d.to}`} style={{ textDecoration: 'underline' }}>{label}</Link> : label}</span></div>;
  const max = Math.max(1, ...(d?.series.map((s) => s.count) ?? [1]));
  return (
    <>
      <Title title="AI Receptionist activity" sub="Counted from the conversations in your CRM." right={<select className="acq-input" aria-label="Period" value={days} onChange={(e) => setDays(Number(e.target.value))} style={{ width: 'auto' }}><option value={7}>Last 7 days</option><option value={30}>Last 30 days</option><option value={90}>Last 90 days</option></select>} />
      <Err msg={error} />
      {!d && !error ? <Skeleton h={90} /> : d && (
        <div style={{ display: 'grid', gap: 16 }}>
          <Card><div className="crm-grid">
            {stat('Conversations', d.conversations)}{stat('Leads captured', d.leadsCaptured, 'aiLeads')}{stat('Appointments booked', d.appointmentsBooked, 'aiBooked')}{stat('Sales won from its leads', d.salesWon, 'aiWon')}{d.salesValue.map((v) => stat(`Value of those sales (${v.currency})`, money(v.value, v.currency), 'aiWon'))}{stat('Left contact details', d.withContactDetails)}{stat('Contact capture rate', d.captureRate === null ? null : `${d.captureRate}%`)}
            {stat('Handed to a person', d.handedToPeople)}{stat('Hand-off rate', d.handoffRate === null ? null : `${d.handoffRate}%`)}{stat('Open', d.open)}{stat('Resolved', d.resolved)}{stat('Receptionist replies', d.aiReplies)}{stat('Staff replies', d.staffReplies)}
          </div></Card>
          <Card title="Conversations per day">
            <div role="img" aria-label="Conversations per day" style={{ display: 'flex', alignItems: 'flex-end', gap: 2, height: 110 }}>
              {d.series.map((s) => <div key={s.day} title={`${s.day}: ${s.count}`} style={{ flex: 1, background: s.count ? 'var(--brand)' : 'var(--line)', height: `${Math.max(3, (s.count / max) * 100)}%`, borderRadius: 2 }} />)}
            </div>
            <p className="acq-faint" style={{ fontSize: 12.5, marginTop: 6 }}>{d.series[0]?.day} → {d.series[d.series.length - 1]?.day}</p>
          </Card>
          <p className="acq-faint" style={{ fontSize: 12.5 }}>Only conversations that are in the CRM are counted. Use Import existing chats on the Conversations page to include earlier ones. A sale counts when its opportunity was created from an enquiry the receptionist captured. The same figures are in Reports.</p>
        </div>
      )}
    </>
  );
}
