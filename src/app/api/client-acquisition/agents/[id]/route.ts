import { detachBotsFromAgent } from '@/lib/telegram/bots';
import { detachDeploymentsFromAgent } from '@/lib/whatsapp/deployments';
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { auditUser } from '@/lib/audit/route';
import { diff } from '@/lib/audit/redact';
import { requireCampaignUser, type CampaignUser } from '@/lib/campaignAuth';
import { configIssues, isKind, sanitizeConfig } from '@/lib/agents/kinds';
import { workspaceScope } from '@/lib/org/scope';
import { presentAgent } from '@/lib/agents/present';
import { newSecret, openSecrets, sealSecrets } from '@/lib/agents/store';
import { goLiveCheck } from '@/lib/knowledge/discovery/golive';
import type { AssistantConfig, VisibilityConfig } from '@/lib/agents/kinds';
import { can, isRole } from '@/lib/org/roles';

export const dynamic = 'force-dynamic';
type Ctx = { params: Promise<{ id: string }> };
const own = async (id: string, u: CampaignUser) => prisma.customAgent.findFirst({ where: { id, ...(await u.scope()).agentWhere } });

export async function GET(req: NextRequest, ctx: Ctx) {
  const u = await requireCampaignUser(req); if (!u.ok) return u.response;
  const { id } = await ctx.params; const a = await own(id, u);
  if (!a) return NextResponse.json({ error: 'Agent not found.' }, { status: 404 });
  const [posts, chats] = await Promise.all([
    a.kind === 'visibility' ? prisma.customAgentPost.findMany({ where: { agentId: a.id, status: { not: 'rejected' } }, orderBy: { createdAt: 'desc' }, take: 60, select: { id: true, slug: true, title: true, summary: true, body: true, status: true, source: true, pushed: true, publishedAt: true, createdAt: true } }) : [],
    a.kind === 'assistant' ? prisma.customAgentChat.findMany({ where: { agentId: a.id }, orderBy: { updatedAt: 'desc' }, take: 40, select: { id: true, channel: true, visitor: true, status: true, messages: true, updatedAt: true } }) : [],
  ]);
  return NextResponse.json({ agent: presentAgent(a, { posts: posts.filter((p) => p.status === 'published').length, drafts: posts.filter((p) => p.status === 'draft').length, chats: chats.length, leads: chats.filter((c) => c.status === 'lead' || c.status === 'handoff').length, handoffs: chats.filter((c) => c.status === 'handoff').length }), posts, chats });
}

/** PATCH { name?, status?, config?, secrets? }. Switching on needs a complete setup; secrets are write-only. */
export async function PATCH(req: NextRequest, ctx: Ctx) {
  const u = await requireCampaignUser(req); if (!u.ok) return u.response;
  if ((await u.scope()).agentReadOnly) return NextResponse.json({ error: 'Viewers can look at agents but not change them.' }, { status: 403 });
  const { id } = await ctx.params; const a = await own(id, u);
  if (!a || !isKind(a.kind)) return NextResponse.json({ error: 'Agent not found.' }, { status: 404 });
  const b = await req.json().catch(() => ({})) as { name?: unknown; status?: unknown; config?: unknown; secrets?: { wpPassword?: unknown; telegramToken?: unknown; rotateWebhookSecret?: unknown }; acknowledge?: unknown };
  const data: Record<string, unknown> = {};
  if (typeof b.name === 'string' && b.name.trim()) data.name = b.name.trim().slice(0, 120);
  // Publishing controls are only changed when the request names them: a form that does not know about them must not reset them.
  const incoming = a.kind === 'visibility' && b.config && typeof b.config === 'object' ? (() => {
    const was = sanitizeConfig('visibility', a.config) as VisibilityConfig, c = { ...(b.config as Record<string, unknown>) };
    for (const k of ['publishMode', 'autopilotPaused', 'weeklyCap', 'locations', 'competitors', 'country', 'language'] as const) if (!(k in c)) c[k] = was[k];
    return c;
  })() : b.config;
  const cfg = b.config !== undefined ? sanitizeConfig(a.kind, incoming) : sanitizeConfig(a.kind, a.config);
  if (b.config !== undefined && a.kind === 'visibility') {
    // Who may switch autopilot on, or change the weekly limit, is decided by role, wherever the change is sent from.
    const was = sanitizeConfig('visibility', a.config) as VisibilityConfig, now = cfg as VisibilityConfig, role = (await u.scope()).agentRole;
    if ((was.publishMode !== now.publishMode || was.autopilotPaused !== now.autopilotPaused || was.weeklyCap !== now.weeklyCap) && role && isRole(role) && !can(role, 'content.settings'))
      return NextResponse.json({ error: 'Only an organization admin or owner can change how articles are published.' }, { status: 403 });
  }
  if (b.config !== undefined) data.config = cfg as unknown as object;
  if (b.secrets) {
    const s = openSecrets(a.secret);
    if (typeof b.secrets.wpPassword === 'string') s.wpPassword = b.secrets.wpPassword.trim().slice(0, 200) || undefined;
    if (typeof b.secrets.telegramToken === 'string') s.telegramToken = b.secrets.telegramToken.trim().slice(0, 200) || undefined;
    if (b.secrets.rotateWebhookSecret) s.webhookSecret = newSecret();
    data.secret = sealSecrets(s);
  }
  if (b.status === 'active' || b.status === 'paused' || b.status === 'draft') {
    if (b.status === 'active') {
      const issues = configIssues(a.kind, cfg); if (issues.length) return NextResponse.json({ error: issues[0], issues }, { status: 400 });
      // A receptionist learning from a website that is still being read, or could not be read, only goes live if the owner says so, with the limits shown.
      if (a.kind === 'assistant') {
        const ac = cfg as AssistantConfig; const gl = await goLiveCheck(workspaceScope(await u.scope()), ac.knowledgeIds, { hasNotes: ac.knowledge.trim().length > 80 }).catch(() => null);
        if (gl?.blockers.length && b.acknowledge !== true) return NextResponse.json({ error: gl.blockers[0], needsAcknowledge: true, blockers: gl.blockers, limitations: gl.limitations }, { status: 409 });
      }
      data.nextRunAt = new Date();
    }
    data.status = b.status;
  }
  const saved = await prisma.customAgent.update({ where: { id: a.id }, data });
  const base = { targetType: 'agent', targetId: a.id, targetName: saved.name };
  if (data.status && data.status !== a.status) await auditUser(req, u, { ...base, action: data.status === 'active' ? 'agent.activated' : 'agent.paused', before: { status: a.status }, after: { status: data.status } });
  const cd = data.config !== undefined ? diff(a.config as Record<string, unknown>, cfg as unknown as Record<string, unknown>) : null;
  if (cd || data.name || data.secret !== undefined) await auditUser(req, u, { ...base, action: 'agent.updated', before: { ...(data.name ? { name: a.name } : {}), ...(cd?.before ?? {}) }, after: { ...(data.name ? { name: saved.name } : {}), ...(cd?.after ?? {}) }, meta: data.secret !== undefined ? { connectionUpdated: true } : undefined });
  return NextResponse.json({ agent: presentAgent(saved) });
}

export async function DELETE(req: NextRequest, ctx: Ctx) {
  const u = await requireCampaignUser(req); if (!u.ok) return u.response;
  if ((await u.scope()).agentReadOnly) return NextResponse.json({ error: 'Viewers can look at agents but not change them.' }, { status: 403 });
  const { id } = await ctx.params; const a = await own(id, u);
  if (!a) return NextResponse.json({ error: 'Agent not found.' }, { status: 404 });
  await detachBotsFromAgent(a.orgId, a.id).catch(() => 0);
  await detachDeploymentsFromAgent(a.orgId, a.id).catch(() => 0);
  await prisma.customAgent.delete({ where: { id: a.id } });
  await auditUser(req, u, { action: 'agent.deleted', targetType: 'agent', targetId: a.id, targetName: a.name });
  return NextResponse.json({ ok: true });
}
