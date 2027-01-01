/** Products and prices for the existing AI Receptionist. Only when an administrator switched it on, and only what any customer may hear: never cost, never stock. */
import type { CustomAgent } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { orgOfAgent } from '../core/conversations';
import { mentioned } from '../scheduling/receptionist';
import { missingTable } from './access';
import { crmSalesEnabled } from './flag';
import { unitPrice } from './unitPrice';

const SHOWN = 25;
export async function catalogueContext(agent: CustomAgent, text: string, recent: { r: string; t: string }[] = []): Promise<string | null> {
  if (!crmSalesEnabled()) return null;
  try {
    const orgId = await orgOfAgent(agent); if (!orgId) return null;
    const s = await prisma.crmSalesSettings.findUnique({ where: { orgId }, select: { aiCatalogue: true, currency: true } }); if (!s?.aiCatalogue) return null;
    const rows = await prisma.crmProduct.findMany({ where: { orgId, active: true }, orderBy: { name: 'asc' }, take: 400, select: { name: true, description: true, price: true, taxInclusive: true, unit: { select: { name: true } } } });
    if (!rows.length) return null;
    const list = rows.length <= SHOWN ? rows : mentioned(rows, [...recent.slice(-6), { r: 'v', t: text }]).slice(0, SHOWN);
    const one = (p: (typeof rows)[number]) => `- ${p.name}: ${unitPrice(p.price.toFixed(), s.currency)} per ${p.unit.name.toLowerCase()}${p.description ? `. ${p.description.replace(/\s+/g, ' ').slice(0, 160)}` : ''}`;
    return `PRODUCTS AND SERVICES, from the business's own price list. These prices are facts you may state. Do not offer discounts, do not promise stock, and do not take an order or a payment: if they want to buy, collect their details for the team.\n${list.length ? list.map(one).join('\n') : ''}${rows.length > list.length ? `\nAlso sold (ask which one they mean before giving a price): ${rows.filter((r) => !list.includes(r)).slice(0, 120).map((r) => r.name).join('; ')}.` : ''}`;
  } catch (e) { if (!missingTable(e)) console.error('[crm-sales] catalogue for the assistant failed:', e instanceof Error ? e.message.slice(0, 160) : 'error'); return null; }
}
