import { z } from 'zod';
import { crmCoreEnabled } from '@/lib/crm/core/flag';
import { reachableOrgs } from '../access';
import type { ToolDef } from '../registry';
import { appointmentTools } from './appointments';
import { automationTools } from './automations';
import { campaignTools } from './campaigns';
import { contentTools } from './content';
import { conversationTools } from './conversations';
import { crmTools } from './crm';
import { prospectingTools } from './prospecting';
import { salesTools } from './sales';
import { crmSalesEnabled } from '@/lib/crm/sales/flag';
import { visibilityTools } from './visibility';
import { workforceTools } from './workforce';

const listOrganizations: ToolDef = {
  name: 'list_organizations', version: '1.0', title: 'List connected organizations', scope: null, level: 'read', minRole: 'viewer',
  description: 'The RUNVAX organizations this connection can use, with the person’s role in each. Call it first when several may be connected, or when a tool asks for organization_id.',
  input: z.strictObject({}), output: z.object({ organizations: z.array(z.object({ id: z.string(), name: z.string(), role: z.string() })) }),
  global: async (s) => ({ organizations: await reachableOrgs(s) }),
};

/** Every finished tool. A new category is added by adding its file here and its permissions to scopes.ts. */
export const allTools = (): ToolDef[] => [listOrganizations, ...prospectingTools(), ...(crmCoreEnabled() ? [...crmTools, ...conversationTools, ...appointmentTools, ...automationTools] : []), ...(crmSalesEnabled() ? salesTools : []), ...campaignTools(), ...workforceTools(), ...visibilityTools, ...contentTools];
export const findTool = (name: unknown) => allTools().find((t) => t.name === name);
