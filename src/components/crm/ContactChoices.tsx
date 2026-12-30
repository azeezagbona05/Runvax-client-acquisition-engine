'use client';
import { useOrg } from '@/context/OrgContext';
import { when } from './api';
import { Pill } from './parts';
import { Card } from '@/components/acq/ui';

interface Choice { off: boolean; since: string | null; byCustomer: boolean; known: boolean }
export type Choices = Record<'email' | 'whatsapp' | 'telegram', Choice>;
const NAME = { email: 'Email', whatsapp: 'WhatsApp', telegram: 'Telegram' } as const;

/** What this customer has agreed to on each channel. Only automatic messages: the team can always answer them. */
export default function ContactChoices({ choices, save }: { choices: Choices; save: (channel: keyof Choices, optedOut: boolean) => void }) {
  const { active } = useOrg(), role = active?.role, manager = !!role && ['owner', 'admin', 'manager'].includes(role);
  return (
    <Card title="Automatic messages">
      <p className="acq-faint" style={{ fontSize: 12.5, marginBottom: 6 }}>Follow-ups sent by themselves. Your team can still reply, and appointment emails still go out.</p>
      {(Object.keys(NAME) as (keyof Choices)[]).map((k) => {
        const c = choices[k];
        return (
          <div key={k} className="crm-choice">
            <div><b>{NAME[k]}</b> <Pill tone={c.off ? 'acq-pill-gray' : 'acq-pill-green'}>{c.off ? 'Off' : 'Allowed'}</Pill>
              {c.off ? <div className="acq-faint">{c.byCustomer ? 'The customer asked for this' : 'Switched off'}{c.since ? `, ${when(c.since)}` : ''}</div> : !c.known && <div className="acq-faint">{k === 'email' ? 'No email address yet' : 'They have not written to you there yet'}</div>}</div>
            {role && role !== 'viewer' && (c.off ? manager && <button className="acq-btn acq-btn-sm" aria-label={`Allow ${NAME[k]}`} onClick={() => { if (confirm(`Only switch ${NAME[k]} back on if the customer asked to hear from you again.`)) save(k, false); }}>Allow again</button>
              : <button className="acq-btn acq-btn-sm" aria-label={`Stop ${NAME[k]}`} onClick={() => save(k, true)}>Stop</button>)}
          </div>);
      })}
    </Card>
  );
}
