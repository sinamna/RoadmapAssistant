import { enqueueEnrichForRoadmap } from '@/lib/queries';
import { kickQueue } from '@/lib/queue';

export const runtime = 'nodejs';

/** Re-research every topic in a roadmap (fresh resources, guides, and cards). */
export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const queued = enqueueEnrichForRoadmap(id);
  kickQueue();
  return Response.json({ ok: true, queued });
}
