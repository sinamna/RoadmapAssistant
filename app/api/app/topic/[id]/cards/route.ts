import { enqueueCards, getTopic } from '@/lib/queries';
import { kickQueue } from '@/lib/queue';

export const runtime = 'nodejs';

/** Regenerate just this topic's review cards in the background. */
export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!getTopic(id)) return Response.json({ error: 'Not found' }, { status: 404 });
  enqueueCards(id);
  kickQueue();
  return Response.json({ ok: true });
}
