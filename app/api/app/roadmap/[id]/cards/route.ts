import { enqueueCardsForRoadmap } from '@/lib/queries';
import { kickQueue } from '@/lib/queue';

export const runtime = 'nodejs';

/**
 * Regenerates review cards for every researched topic in a roadmap, using the
 * richer question formats. Replaces the existing cards and their scheduling.
 */
export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const queued = enqueueCardsForRoadmap(id);
  kickQueue();
  return Response.json({ ok: true, queued });
}
