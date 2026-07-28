import { enqueueMissingProjects, setProjectTaskDone } from '@/lib/queries';
import { kickQueue } from '@/lib/queue';

export const runtime = 'nodejs';

/** Toggle one checklist item. */
export async function POST(req: Request) {
  const { taskId, done } = (await req.json()) as { taskId?: string; done?: boolean };
  if (!taskId || typeof done !== 'boolean') {
    return Response.json({ error: 'taskId and done are required' }, { status: 400 });
  }
  if (!setProjectTaskDone(taskId, done)) {
    return Response.json({ error: 'Not found' }, { status: 404 });
  }
  return Response.json({ ok: true });
}

/**
 * Queue project generation for phases that don't have one yet. Backfills
 * roadmaps created before projects existed; safe to call repeatedly.
 */
export async function PUT(req: Request) {
  const { roadmapId } = (await req.json().catch(() => ({}))) as { roadmapId?: string };
  const queued = enqueueMissingProjects(roadmapId);
  kickQueue();
  return Response.json({ ok: true, queued });
}
