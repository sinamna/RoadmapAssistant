import {
  deleteAllCards,
  deleteCardsForRoadmap,
  deleteCardsForRoadmaps,
  enqueueCardsForAllRoadmaps,
  enqueueCardsForRoadmap,
  getActiveFocusPlan,
} from '@/lib/queries';
import { kickQueue } from '@/lib/queue';

export const runtime = 'nodejs';

/**
 * Manage review cards across a scope.
 *
 *   { action: 'regenerate' | 'delete', scope: 'all' | 'roadmap' | 'focus', roadmapId? }
 *
 * regenerate re-queues card generation in the background; delete removes the
 * cards (and their scheduling) immediately.
 */
export async function POST(req: Request) {
  let body: { action?: unknown; scope?: unknown; roadmapId?: unknown };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return Response.json({ error: 'Invalid JSON body.' }, { status: 400 });
  }

  const action = body.action === 'delete' ? 'delete' : 'regenerate';
  const scope = body.scope === 'roadmap' ? 'roadmap' : body.scope === 'focus' ? 'focus' : 'all';
  const roadmapId = typeof body.roadmapId === 'string' ? body.roadmapId : null;

  // Resolve the roadmap set for the scope.
  let roadmapIds: string[] | 'all';
  if (scope === 'roadmap') {
    if (!roadmapId) return Response.json({ error: 'roadmapId required' }, { status: 400 });
    roadmapIds = [roadmapId];
  } else if (scope === 'focus') {
    roadmapIds = getActiveFocusPlan()?.roadmaps.map((r) => r.id) ?? [];
  } else {
    roadmapIds = 'all';
  }

  if (action === 'delete') {
    const removed =
      roadmapIds === 'all'
        ? deleteAllCards()
        : roadmapIds.length === 1
          ? deleteCardsForRoadmap(roadmapIds[0])
          : deleteCardsForRoadmaps(roadmapIds);
    return Response.json({ ok: true, removed });
  }

  // regenerate
  let queued = 0;
  if (roadmapIds === 'all') queued = enqueueCardsForAllRoadmaps();
  else for (const id of roadmapIds) queued += enqueueCardsForRoadmap(id);
  kickQueue();
  return Response.json({ ok: true, queued });
}
