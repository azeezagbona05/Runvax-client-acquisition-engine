import { describe, it, expect } from 'vitest';
import { categoryOf, streamOf } from '@/lib/audit/catalog';

describe('admin interventions', () => {
  it('are all filed in the security stream', () => {
    for (const a of ['org.suspended_by_admin', 'org.reactivated_by_admin', 'admin.webhook_disabled', 'whatsapp.deployment_paused_by_admin', 'content.key.revoke']) expect([a, streamOf(a)]).toEqual([a, 'security']);
    expect(categoryOf('org.suspended_by_admin')).toBe('security');
  });
});
