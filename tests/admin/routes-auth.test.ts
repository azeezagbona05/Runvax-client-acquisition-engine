import { describe, it, expect, vi } from 'vitest';

const touched = vi.hoisted(() => vi.fn());
import { NextResponse } from 'next/server';

vi.mock('@/lib/adminAuth', () => ({ requireAdmin: async () => ({ ok: false, response: NextResponse.json({ error: 'Forbidden' }, { status: 403 }) }) }));
vi.mock('@/lib/adminConsole/organizations', () => ({ listOrganizations: touched, getOrganization: touched, setOrganizationStatus: touched }));
vi.mock('@/lib/adminConsole/users', () => ({ getUserDetail: touched, setUserSuspended: touched }));
vi.mock('@/lib/adminConsole/agents', () => ({ listAgents: touched, getAgent: touched }));
vi.mock('@/lib/adminConsole/agentConnect', () => ({ platformsView: touched, telegramView: touched, whatsappView: touched, developerView: touched, runConnectAction: touched }));
vi.mock('@/lib/adminConsole/auditLogs', () => ({ listOrgLogs: touched, listAdminLogs: touched, getOrgLog: touched, exportOrgLogsCsv: touched }));
vi.mock('@/lib/adminConsole/overview', () => ({ getOverview: touched, clampWindow: () => 30 }));

import { GET as overview } from '@/app/api/admin/overview/route';
import { GET as orgList } from '@/app/api/admin/organizations/route';
import { GET as orgGet, POST as orgPost } from '@/app/api/admin/organizations/[id]/route';
import { GET as userDetail } from '@/app/api/admin/users/[id]/detail/route';
import { POST as userStatus } from '@/app/api/admin/users/[id]/status/route';
import { GET as agentList } from '@/app/api/admin/agents/route';
import { GET as agentGet } from '@/app/api/admin/agents/[id]/route';
import { GET as connectGet } from '@/app/api/admin/agent-connect/route';
import { POST as connectAction } from '@/app/api/admin/agent-connect/action/route';
import { GET as auditGet } from '@/app/api/admin/audit-logs/route';
import { NextRequest } from 'next/server';

const req = (m = 'GET') => new NextRequest('http://x/api/admin/x', { method: m, body: m === 'POST' ? JSON.stringify({ action: 'suspend', reason: 'long enough', confirm: true }) : undefined });

describe('new admin routes reject non-admins before touching data', () => {
  it('returns 403 and never calls the data layer', async () => {
    const res = [await overview(req()), await orgList(req()), await orgGet(req(), { params: { id: 'o1' } }), await orgPost(req('POST'), { params: { id: 'o1' } }),
      await userDetail(req(), { params: { id: 'u1' } }), await userStatus(req('POST'), { params: { id: 'u1' } }), await agentList(req()), await agentGet(req(), { params: { id: 'a1' } }), await connectGet(req()), await connectAction(req('POST')), await auditGet(req())];
    expect(res.map((r) => r.status)).toEqual([403, 403, 403, 403, 403, 403, 403, 403, 403, 403, 403]);
    expect(touched).not.toHaveBeenCalled();
  });
});
