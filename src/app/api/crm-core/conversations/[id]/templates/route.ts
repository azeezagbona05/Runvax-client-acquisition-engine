import { NextRequest, NextResponse } from 'next/server';
import { crmRoute } from '@/lib/crm/core/route';
import { conversationTemplates } from '@/lib/crm/core/conversations';

/** The approved WhatsApp templates available in this conversation (empty for other channels). */
export const GET = (req: NextRequest, { params }: { params: { id: string } }) => crmRoute(req, 'agent', async (a) => NextResponse.json({ templates: await conversationTemplates(a, params.id) }));
