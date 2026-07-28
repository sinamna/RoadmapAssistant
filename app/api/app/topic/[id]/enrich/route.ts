import { enqueueEnrich, getTopic } from '@/lib/queries';
import { kickQueue } from '@/lib/queue';

export const runtime = 'nodejs';

/** Re-research one topic in the background: fresh resources, guide, and cards. */
export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!getTopic(id)) return Response.json({ error: 'Not found' }, { status: 404 });
  enqueueEnrich(id);
  kickQueue();
  return Response.json({ ok: true });
}
