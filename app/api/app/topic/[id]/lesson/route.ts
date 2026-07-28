import { enqueueLesson, getLesson, getTopic, kvSet } from '@/lib/queries';
import { kickQueue } from '@/lib/queue';
import { modelFor } from '@/lib/settings';

export const runtime = 'nodejs';

/**
 * Starts (or restarts) lesson generation for a topic.
 *
 * Deliberately expensive — Opus 4.8 at high effort — and it jumps ahead of all
 * background research, because the user is sitting there waiting for it.
 *
 * An optional `feedback` in the body (a preset reason like "too shallow") is a
 * correction hint for a rewrite. It's stashed for the queue worker and always
 * overwritten, so a plain regenerate never reuses a stale hint.
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!getTopic(id)) return Response.json({ error: 'Not found' }, { status: 404 });

  let feedback = '';
  try {
    const body = (await req.json()) as { feedback?: unknown };
    if (typeof body?.feedback === 'string') feedback = body.feedback.slice(0, 400);
  } catch {
    /* no body — a plain generate */
  }
  kvSet(`lesson_feedback:${id}`, feedback);

  enqueueLesson(id);
  kickQueue();
  return Response.json({ ok: true, status: 'pending', model: modelFor('lesson') });
}

/** Poll target while a lesson is being written. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const lesson = getLesson(id);
  return Response.json(
    {
      status: lesson?.status ?? null,
      diagrams: lesson?.diagrams ?? 0,
      words: lesson?.words ?? 0,
      error: lesson?.error ?? null,
    },
    { headers: { 'cache-control': 'no-store' } },
  );
}
