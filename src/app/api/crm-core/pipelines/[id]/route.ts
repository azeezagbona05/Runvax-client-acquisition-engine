import { auditOrgUser } from '@/lib/audit/route';
import { NextRequest, NextResponse } from 'next/server';
import { crmRoute, body } from '@/lib/crm/core/route';
import { CrmError } from '@/lib/crm/core/service';
import { savePipeline, archivePipeline, saveStage, moveStage, deleteStage } from '@/lib/crm/core/pipeline';

export const dynamic = 'force-dynamic';
/** { action: rename (name?, currency?) | archive | stage (stageId?, name?, kind?) | move_stage (stageId, direction) | delete_stage (stageId) } */
export const PATCH = (req: NextRequest, { params }: { params: { id: string } }) => crmRoute(req, 'manager', async (a) => {
  const b = await body(req), id = params.id, stageId = b.stageId ? String(b.stageId) : null;
  switch (b.action) {
    case 'rename': await savePipeline(a, id, b); break;
    case 'archive': await archivePipeline(a, id); break;
    case 'stage': await saveStage(a, id, stageId, b); break;
    case 'move_stage': await moveStage(a, id, stageId ?? '', b.direction); break;
    case 'delete_stage': await deleteStage(a, id, stageId ?? ''); break;
    default: throw new CrmError(400, 'Unknown action');
  }
  await auditOrgUser(req, a.orgId, a.userId, { action: 'crm.pipeline.changed', targetType: 'crm_pipeline', targetId: id, meta: { change: String(b.action), stageId: stageId ?? undefined } });
  return NextResponse.json({ ok: true });
});
