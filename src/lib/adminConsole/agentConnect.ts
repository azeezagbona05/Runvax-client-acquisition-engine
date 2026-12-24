import { prisma } from '@/lib/prisma';
import { recordAudit } from '@/lib/audit/service';
import { metaConfigStatus } from '@/lib/whatsapp/graph';
import { whatsappStudioEnabled, coexistenceEnabled } from '@/lib/whatsapp/flag';

const DAY = 86_400_000;
const per = (n: unknown, d = 25) => Math.min(Math.max(Math.floor(Number(n) || d), 5), 100);
const pg = (n: unknown) => Math.max(Math.floor(Number(n) || 1), 1);
const toMap = <T extends { _count: { _all: number } }>(rows: T[], key: (r: T) => string) => { const o: Record<string, number> = {}; for (const r of rows) o[key(r)] = (o[key(r)] ?? 0) + r._count._all; return o; };
async function safe<T>(p: Promise<T>, fb: T): Promise<T> { try { return await p; } catch { return fb; } }
const orgNames = async (ids: (string | null)[]) => { const u = Array.from(new Set(ids.filter((x): x is string => !!x))); return new Map((u.length ? await prisma.organization.findMany({ where: { id: { in: u } }, select: { id: true, name: true, status: true } }) : []).map((o) => [o.id, o])); };

/** Connected platforms: what each channel is, whether it is really live, and its live counts. Statuses come from the code and database, not from the menu. */
export async function platformsView() {
  const since = new Date(Date.now() - 30 * DAY);
  const [tgBots, tgErr, waConn, waNums, waDep, webChats, keys, req30, wp] = await Promise.all([
    prisma.telegramBot.groupBy({ by: ['status'], where: { deletedAt: null }, _count: { _all: true } }),
    prisma.telegramBot.count({ where: { deletedAt: null, lastErrorAt: { not: null } } }),
    prisma.whatsAppConnection.groupBy({ by: ['status'], _count: { _all: true } }),
    prisma.whatsAppPhoneNumber.count(),
    prisma.whatsAppDeployment.groupBy({ by: ['status'], where: { deletedAt: null }, _count: { _all: true } }),
    prisma.customAgentChat.count({ where: { channel: 'web', createdAt: { gte: since } } }),
    prisma.contentApiKey.count({ where: { revokedAt: null } }),
    safe(prisma.contentApiRequestLog.count({ where: { at: { gte: since } } }), 0),
    safe(prisma.customAgent.count({ where: { kind: 'visibility', status: 'active' } }), 0),
  ]);
  const meta = metaConfigStatus();
  const tg = toMap(tgBots, (r) => r.status), waC = toMap(waConn, (r) => r.status), waD = toMap(waDep, (r) => r.status);
  const studio = whatsappStudioEnabled();
  return {
    platforms: [
      { id: 'telegram', name: 'Telegram', type: 'Messaging channel', implementation: 'live', note: 'Bot Studio is live.', connections: Object.values(tg).reduce((a, b) => a + b, 0), active: tg.active ?? 0, withErrors: tgErr },
      { id: 'whatsapp', name: 'WhatsApp', type: 'Messaging channel (Meta Cloud API)', implementation: studio && meta.ok ? 'enabled' : 'built-not-enabled', note: !studio ? 'Built, but the Studio switch (WHATSAPP_STUDIO) is off in this environment.' : meta.ok ? 'Studio is on and the Meta settings are present. Meta app review and business verification are not verifiable from here.' : `Studio is on but Meta settings are missing: ${meta.missing.join(', ')}.`, connections: Object.values(waC).reduce((a, b) => a + b, 0), active: waD.active ?? 0, withErrors: await prisma.whatsAppConnection.count({ where: { lastErrorAt: { not: null }, disconnectedAt: null } }), extra: `${waNums} phone numbers` },
      { id: 'web', name: 'Website chat widget', type: 'Embed', implementation: 'live', note: 'Embedded with a public key. Installs are not recorded as separate deployments, so only chat volume is shown.', connections: null, active: null, withErrors: null, extra: `${webChats} chats in 30 days` },
      { id: 'wordpress', name: 'WordPress', type: 'Publishing destination for the Visibility Agent', implementation: 'live', note: 'Configured per Visibility Agent as a publish destination, not a separate connection record.', connections: null, active: wp, withErrors: null, extra: `${wp} active visibility agents` },
      { id: 'content-api', name: 'Content API & webhooks', type: 'Custom API integration', implementation: 'live', note: 'Keys, scopes, request log and signed webhooks.', connections: keys, active: keys, withErrors: null, extra: `${req30} API requests in 30 days` },
      ...['React', 'Next.js', 'Laravel', 'Shopify'].map((n) => ({ id: n.toLowerCase(), name: n, type: 'SDK / plugin', implementation: 'not-implemented', note: 'No dedicated SDK or plugin exists in the product. The embed script and Content API are the supported routes.', connections: null, active: null, withErrors: null })),
    ],
  };
}

export async function telegramView(p: { page?: unknown; q?: unknown; status?: unknown; pageSize?: unknown }) {
  const pageSize = per(p.pageSize), page = pg(p.page), q = String(p.q ?? '').trim().slice(0, 60);
  const where = { deletedAt: null, ...(p.status ? { status: String(p.status).slice(0, 14) } : {}), ...(q ? { OR: [{ name: { contains: q } }, { username: { contains: q } }] } : {}) };
  const day = new Date(Date.now() - DAY);
  const [total, bots, byStatus, upd] = await Promise.all([
    prisma.telegramBot.count({ where }),
    prisma.telegramBot.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (page - 1) * pageSize, take: pageSize, select: { id: true, orgId: true, name: true, username: true, status: true, webhookStatus: true, assignedAgentId: true, connectedAt: true, lastWebhookAt: true, lastMessageAt: true, lastErrorAt: true, lastErrorCode: true, _count: { select: { contacts: true } } } }),
    prisma.telegramBot.groupBy({ by: ['status'], where: { deletedAt: null }, _count: { _all: true } }),
    prisma.telegramUpdate.groupBy({ by: ['status'], where: { receivedAt: { gte: day } }, _count: { _all: true } }),
  ]);
  const orgs = await orgNames(bots.map((b) => b.orgId));
  const agentIds = bots.map((b) => b.assignedAgentId).filter((x): x is string => !!x);
  const agents = agentIds.length ? await prisma.customAgent.findMany({ where: { id: { in: agentIds } }, select: { id: true, name: true } }) : [];
  const aM = new Map(agents.map((a) => [a.id, a.name]));
  return { total, page, pageSize, byStatus: toMap(byStatus, (r) => r.status), updates24h: toMap(upd, (r) => r.status), rows: bots.map((b) => ({ id: b.id, org: orgs.get(b.orgId) ?? null, orgId: b.orgId, name: b.name, username: b.username, status: b.status, webhookStatus: b.webhookStatus, agent: b.assignedAgentId ? aM.get(b.assignedAgentId) ?? '(deleted)' : null, contacts: b._count.contacts, connectedAt: b.connectedAt, lastWebhookAt: b.lastWebhookAt, lastMessageAt: b.lastMessageAt, lastErrorAt: b.lastErrorAt, lastErrorCode: b.lastErrorCode })) };
}

/** WhatsApp operations. Meta settings are reported as present/missing by name only: no value, secret or token is ever returned. */
export async function whatsappView() {
  const meta = metaConfigStatus();
  const since = new Date(Date.now() - 7 * DAY);
  const [conns, nums, deps, msgs, msgFail, tpl, evt, connTotal] = await Promise.all([
    prisma.whatsAppConnection.findMany({ orderBy: { createdAt: 'desc' }, take: 50, select: { id: true, orgId: true, wabaId: true, wabaName: true, status: true, businessVerification: true, tokenExpiresAt: true, lastSyncAt: true, lastWebhookAt: true, lastErrorAt: true, lastErrorCode: true, disconnectedAt: true, connectedAt: true } }),
    prisma.whatsAppPhoneNumber.findMany({ orderBy: { createdAt: 'desc' }, take: 100, select: { id: true, orgId: true, connectionId: true, displayPhone: true, verifiedName: true, qualityRating: true, messagingTier: true, metaStatus: true, coexistence: true, lastSyncAt: true } }),
    prisma.whatsAppDeployment.findMany({ where: { deletedAt: null }, orderBy: { createdAt: 'desc' }, take: 100, select: { id: true, orgId: true, phoneRowId: true, agentId: true, name: true, status: true, activatedAt: true } }),
    prisma.whatsAppMessage.groupBy({ by: ['direction', 'status'], where: { createdAt: { gte: since } }, _count: { _all: true } }),
    prisma.whatsAppMessage.groupBy({ by: ['errorCode'], where: { createdAt: { gte: since }, status: 'failed' }, _count: { _all: true } }),
    prisma.whatsAppTemplate.groupBy({ by: ['status'], _count: { _all: true } }),
    prisma.whatsAppEvent.groupBy({ by: ['status'], _count: { _all: true } }),
    prisma.whatsAppConnection.count(),
  ]);
  const orgs = await orgNames([...conns.map((c) => c.orgId), ...nums.map((n) => n.orgId)]);
  const agentIds = deps.map((d) => d.agentId).filter((x): x is string => !!x);
  const agents = agentIds.length ? await prisma.customAgent.findMany({ where: { id: { in: agentIds } }, select: { id: true, name: true } }) : [];
  const aM = new Map(agents.map((a) => [a.id, a.name]));
  const msgMap: Record<string, number> = {}; for (const r of msgs) msgMap[`${r.direction}:${r.status}`] = r._count._all;
  const numByConn = new Map<string, typeof nums>(); for (const n of nums) numByConn.set(n.connectionId, [...(numByConn.get(n.connectionId) ?? []), n]);
  const depByPhone = new Map<string, typeof deps>(); for (const d of deps) depByPhone.set(d.phoneRowId, [...(depByPhone.get(d.phoneRowId) ?? []), d]);
  return {
    meta: {
      studioEnabled: whatsappStudioEnabled(), coexistenceEnabled: coexistenceEnabled(), configComplete: meta.ok, missing: meta.missing,
      graphVersion: process.env.META_GRAPH_VERSION?.trim() || null, signupVersion: (process.env.META_EMBEDDED_SIGNUP_VERSION ?? 'v5').trim(),
      webhookVerifyTokenSet: !!process.env.META_WEBHOOK_VERIFY_TOKEN?.trim(), appIdSet: !!process.env.META_APP_ID?.trim(),
      notVerifiable: ['App Review and Advanced Access status', 'Business verification of the RUNVAX Meta business', 'Whether Meta has approved any permission'],
    },
    connectionsTotal: connTotal,
    connections: conns.map((c) => ({ ...c, org: orgs.get(c.orgId) ?? null, numbers: (numByConn.get(c.id) ?? []).map((n) => ({ ...n, org: undefined, deployments: (depByPhone.get(n.id) ?? []).map((d) => ({ id: d.id, name: d.name, status: d.status, agent: d.agentId ? aM.get(d.agentId) ?? '(deleted)' : null })) })) })),
    messages7d: msgMap, failedByCode: msgFail.map((r) => ({ code: r.errorCode ?? 'unknown', count: r._count._all })), templates: toMap(tpl, (r) => r.status), events: toMap(evt, (r) => r.status),
  };
}

/** API keys (metadata only) and webhooks with delivery health. */
export async function developerView(p: { page?: unknown; q?: unknown; pageSize?: unknown }) {
  const pageSize = per(p.pageSize), page = pg(p.page), q = String(p.q ?? '').trim().slice(0, 60);
  const day = new Date(Date.now() - DAY);
  const keyWhere = q ? { OR: [{ label: { contains: q } }, { prefix: { contains: q } }] } : {};
  const [kTotal, keys, req, hooks, del, failedDel] = await Promise.all([
    prisma.contentApiKey.count({ where: keyWhere }),
    prisma.contentApiKey.findMany({ where: keyWhere, orderBy: { createdAt: 'desc' }, skip: (page - 1) * pageSize, take: pageSize, select: { id: true, orgId: true, label: true, prefix: true, scopes: true, createdAt: true, lastUsedAt: true, expiresAt: true, revokedAt: true, replacedById: true } }),
    prisma.contentApiRequestLog.groupBy({ by: ['keyId'], where: { at: { gte: day } }, _count: { _all: true } }),
    prisma.contentWebhook.findMany({ orderBy: { createdAt: 'desc' }, take: 100, select: { id: true, orgId: true, url: true, events: true, status: true, failureStreak: true, lastDeliveryAt: true, lastStatus: true, disabledReason: true, createdAt: true } }),
    prisma.contentWebhookDelivery.groupBy({ by: ['status'], where: { createdAt: { gte: day } }, _count: { _all: true } }),
    prisma.contentWebhookDelivery.findMany({ where: { status: { in: ['failed', 'pending'] }, attempts: { gt: 0 } }, orderBy: { createdAt: 'desc' }, take: 20, select: { id: true, orgId: true, webhookId: true, type: true, status: true, attempts: true, nextAttemptAt: true, responseStatus: true, error: true, createdAt: true } }),
  ]);
  const errReq = await prisma.contentApiRequestLog.groupBy({ by: ['keyId'], where: { at: { gte: day }, status: { gte: 400 } }, _count: { _all: true } });
  const reqM = new Map(req.map((r) => [r.keyId, r._count._all])), errM = new Map(errReq.map((r) => [r.keyId, r._count._all]));
  const orgs = await orgNames([...keys.map((k) => k.orgId), ...hooks.map((h) => h.orgId), ...failedDel.map((d) => d.orgId)]);
  const origin = (u: string) => { try { return new URL(u).origin; } catch { return '(invalid URL)'; } };
  return {
    keys: { total: kTotal, page, pageSize, rows: keys.map((k) => ({ ...k, org: orgs.get(k.orgId) ?? null, requests24h: reqM.get(k.id) ?? 0, errors24h: errM.get(k.id) ?? 0 })) },
    webhooks: hooks.map((h) => ({ id: h.id, orgId: h.orgId, org: orgs.get(h.orgId) ?? null, endpoint: origin(h.url), events: h.events, status: h.status, failureStreak: h.failureStreak, lastDeliveryAt: h.lastDeliveryAt, lastStatus: h.lastStatus, disabledReason: h.disabledReason })),
    deliveries24h: toMap(del, (r) => r.status),
    failedDeliveries: failedDel.map((d) => ({ ...d, org: orgs.get(d.orgId) ?? null })),
  };
}

export type ConnectAction = 'revoke_api_key' | 'disable_webhook' | 'pause_whatsapp_deployment';
export type ConnectResult = { ok: true; summary: string } | { ok: false; code: 'NOT_FOUND' | 'BAD_STATE' | 'REASON_REQUIRED'; message: string };

/**
 * The few safe, reversible-by-the-customer interventions: revoke an API key, switch off a webhook, pause a WhatsApp deployment.
 * Each needs a reason, writes the organization's audit log and the admin log in the same transaction, and never reads or returns a secret.
 * Telegram is read-only here on purpose: pausing a live bot means calling Telegram with the customer's token.
 */
export async function runConnectAction(i: { action: ConnectAction; id: string; reason: string; adminUserId: string; adminEmail: string; ip?: string | null; userAgent?: string | null; requestId?: string | null }): Promise<ConnectResult> {
  const reason = i.reason.trim();
  if (reason.length < 5) return { ok: false, code: 'REASON_REQUIRED', message: 'Give a reason of at least 5 characters.' };
  const meta = { ip: i.ip, userAgent: i.userAgent, requestId: i.requestId };
  return prisma.$transaction(async (tx) => {
    const log = (title: string, action: string) => tx.adminAuditLog.create({ data: { actorEmail: i.adminEmail, action, title, detail: reason } });
    if (i.action === 'revoke_api_key') {
      const k = await tx.contentApiKey.findUnique({ where: { id: i.id }, select: { id: true, orgId: true, label: true, revokedAt: true } });
      if (!k) return { ok: false, code: 'NOT_FOUND', message: 'API key not found.' } as const;
      if (k.revokedAt) return { ok: false, code: 'BAD_STATE', message: 'This key is already revoked.' } as const;
      await tx.contentApiKey.update({ where: { id: k.id }, data: { revokedAt: new Date() } });
      await recordAudit(tx, { orgId: k.orgId, actorType: 'admin', actorId: i.adminUserId, actorLabel: i.adminEmail.slice(0, 80), action: 'content.key.revoke', targetType: 'content_key', targetId: k.id, targetName: k.label, description: `API key revoked by RUNVAX admin: ${reason}`.slice(0, 240), meta: { reason }, ...meta });
      await log(`Revoked API key "${k.label}"`, 'api_key_revoked');
      return { ok: true, summary: 'API key revoked. Requests with it are refused immediately.' } as const;
    }
    if (i.action === 'disable_webhook') {
      const h = await tx.contentWebhook.findUnique({ where: { id: i.id }, select: { id: true, orgId: true, status: true, url: true } });
      if (!h) return { ok: false, code: 'NOT_FOUND', message: 'Webhook not found.' } as const;
      if (h.status === 'disabled') return { ok: false, code: 'BAD_STATE', message: 'This webhook is already switched off.' } as const;
      await tx.contentWebhook.update({ where: { id: h.id }, data: { status: 'disabled', disabledReason: `Switched off by RUNVAX support: ${reason}`.slice(0, 200) } });
      await recordAudit(tx, { orgId: h.orgId, actorType: 'admin', actorId: i.adminUserId, actorLabel: i.adminEmail.slice(0, 80), action: 'webhook.disabled_by_admin', targetType: 'webhook', targetId: h.id, description: `Webhook switched off by RUNVAX admin: ${reason}`.slice(0, 240), before: { status: h.status }, after: { status: 'disabled' }, meta: { reason }, ...meta });
      await log('Switched off a webhook', 'webhook_disabled');
      return { ok: true, summary: 'Webhook switched off. The customer can switch it back on.' } as const;
    }
    const d = await tx.whatsAppDeployment.findUnique({ where: { id: i.id }, select: { id: true, orgId: true, name: true, status: true, deletedAt: true } });
    if (!d || d.deletedAt) return { ok: false, code: 'NOT_FOUND', message: 'Deployment not found.' } as const;
    if (d.status !== 'active') return { ok: false, code: 'BAD_STATE', message: `Only an active deployment can be paused (this one is ${d.status}).` } as const;
    await tx.whatsAppDeployment.update({ where: { id: d.id }, data: { status: 'paused', activeKey: null } });
    await recordAudit(tx, { orgId: d.orgId, actorType: 'admin', actorId: i.adminUserId, actorLabel: i.adminEmail.slice(0, 80), action: 'whatsapp.deployment_paused_by_admin', targetType: 'wa_deployment', targetId: d.id, targetName: d.name, description: `WhatsApp deployment paused by RUNVAX admin: ${reason}`.slice(0, 240), before: { status: 'active' }, after: { status: 'paused' }, meta: { reason }, ...meta });
    await log(`Paused WhatsApp deployment "${d.name}"`, 'wa_deployment_paused');
    return { ok: true, summary: 'Deployment paused. The customer can reactivate it.' } as const;
  });
}
