'use client';

import { useState } from 'react';
import Image from 'next/image';
import { Radar, Users, Send, Workflow, Bot, Inbox, Briefcase } from 'lucide-react';
import { SHOTS, type ShotId } from './shots';
import { CAREER_AGENT_ENABLED } from '@/lib/careerFlag';

const TABS: Array<{ id: ShotId; label: string; icon: typeof Radar; title: string; body: string }> = [
  { id: 'discover', label: 'Prospect discovery', icon: Radar, title: 'Find the businesses you want to work with.', body: 'Search by category and place, filter by what matters, and keep loading nearby areas until you hit your number.' },
  { id: 'organize', label: 'Lead management', icon: Users, title: 'Keep every prospect organised.', body: 'Lead lists, imports and exports. See who has an email, who has been contacted and who is ready for a campaign.' },
  { id: 'campaign', label: 'Campaigns', icon: Send, title: 'Run campaigns you have reviewed.', body: 'Leads, emails, schedule and sending settings in one place. Nothing sends until you press Run.' },
  { id: 'engage', label: 'Automation builder', icon: Workflow, title: 'Describe the goal. Get the sequence.', body: 'The AI Campaign Builder turns a plain-English goal into a planned five-touch sequence you can edit.' },
  { id: 'agents', label: 'AI agents', icon: Bot, title: 'Deploy agents to your website.', body: 'Build a Receptionist that answers and qualifies visitors, or a Visibility Agent that gets your site found.' },
  { id: 'convert', label: 'Inbox & opportunities', icon: Inbox, title: 'Every reply, sorted by intent.', body: 'Replies are classified and follow-ups stop on their own. Move interested prospects through your pipeline.' },
  ...(CAREER_AGENT_ENABLED ? [{ id: 'career' as ShotId, label: 'Career Agent', icon: Briefcase, title: 'Point the engine at your career.', body: 'Upload a CV, get scored job matches from public boards, and approve tailored applications.' },
] : []),
];

export default function ProductShowcase() {
  const [active, setActive] = useState<ShotId>('discover');
  const tab = TABS.find((t) => t.id === active)!;
  const shot = SHOTS[active];

  return (
    <div className="rvx-reveal">
      <div className="rvx-tabs" role="tablist" aria-label="Product areas">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            id={`rvx-tab-${t.id}`}
            aria-selected={active === t.id}
            aria-controls="rvx-show-panel"
            className="rvx-tab"
            onClick={() => setActive(t.id)}
          >
            <t.icon className="w-4 h-4" /> {t.label}
          </button>
        ))}
      </div>

      <div className="rvx-show" id="rvx-show-panel" role="tabpanel" aria-labelledby={`rvx-tab-${active}`}>
        <div className="rvx-show-copy">
          <span className="rvx-eyebrow">{tab.label}</span>
          <h3>{tab.title}</h3>
          <p className="rvx-body">{tab.body}</p>
          <p className="rvx-small" style={{ margin: 0 }}>{shot.caption}. Real screen; phone numbers masked.</p>
        </div>
        <div className="rvx-show-stage">
          <div className="rvx-frame" key={active} style={{ animation: 'rvx-pop 0.45s var(--ease)' }}>
            <div className="rvx-frame-bar">
              <span className="rvx-frame-dots"><i /><i /><i /></span>
              <span className="rvx-mono">{shot.path}</span>
            </div>
            <Image src={shot.src} alt={shot.alt} width={shot.w} height={shot.h} sizes="(min-width: 1000px) 820px, 100vw" />
          </div>
        </div>
      </div>
    </div>
  );
}
