import { notFound, redirect } from 'next/navigation';
import BusinessBillingPanel from '@/components/billing/BusinessBillingPanel';
import { businessBillingOn } from '@/lib/business/rules';
import Link from 'next/link';
import SettingsShell from '@/components/settings/SettingsShell';
import ApiKeysPanel from '@/components/settings/ApiKeysPanel';
import McpConnectionsPanel from '@/components/settings/McpConnectionsPanel';
import WebhooksPanel from '@/components/settings/WebhooksPanel';
import DomainsPanel from '@/components/settings/DomainsPanel';
import EmailInfraPanel from '@/components/settings/EmailInfraPanel';
import AiSettingsPanel from '@/components/settings/AiSettingsPanel';
import AppearancePanel from '@/components/settings/AppearancePanel';
import NotificationsPanel from '@/components/settings/NotificationsPanel';
import OutreachSettingsPanel from '@/components/settings/OutreachSettingsPanel';
import ActivityPanel from '@/components/settings/ActivityPanel';
import TeamPanel from '@/components/acq/crm/TeamPanel';
import { findItem, itemHref } from '@/lib/settingsNav';

export const metadata = { title: 'Settings' };

export default async function SettingsSection({ params }: { params: Promise<{ section: string }> }) {
  const { section } = await params;
  const item = findItem(section);
  if (!item) notFound();
  if (item.id === 'billing' && !businessBillingOn()) redirect('/pricing');
  return (
    <SettingsShell current={item.id}>
      {item.id === 'billing' ? <BusinessBillingPanel /> : item.id === 'team' ? <TeamPanel /> : item.id === 'activity' ? <ActivityPanel surface="activity" /> : item.id === 'security-audit' ? <ActivityPanel surface="security" /> : item.id === 'mcp' ? <McpConnectionsPanel /> : item.id === 'api-keys' ? <ApiKeysPanel /> : item.id === 'webhooks' ? <WebhooksPanel /> : item.id === 'domains' ? <DomainsPanel /> : item.id === 'email-infrastructure' ? <EmailInfraPanel /> : item.id === 'appearance' ? <AppearancePanel /> : item.id === 'notifications' ? <NotificationsPanel /> : item.id === 'ai' ? <AiSettingsPanel /> : item.id === 'outreach' ? <OutreachSettingsPanel /> : item.href ? (
        <p style={{ fontSize: 14 }}>This lives on its own page: <Link href={itemHref(item)} style={{ color: '#6d28d9' }}>open {item.label}</Link>.</p>
      ) : (
        <div style={{ border: '1px dashed #d1d5db', borderRadius: 12, padding: 20, fontSize: 14, color: '#374151' }}>
          <p style={{ margin: 0 }}><strong>{item.label} is not available yet.</strong> {item.blurb}</p>
          {item.meanwhile && <p style={{ margin: '10px 0 0' }}>For now, use <Link href={item.meanwhile.href} style={{ color: '#6d28d9' }}>{item.meanwhile.label}</Link>.</p>}
        </div>
      )}
    </SettingsShell>
  );
}
