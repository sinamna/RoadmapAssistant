import { askQuestion, getQAThread, getTopic } from '@/lib/queries';
import { kickQueue } from '@/lib/queue';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** The Q&A thread for a topic. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return Response.json(
    {
      thread: getQAThread(id).map((q) => ({
        id: q.id,
        question: q.question,
        answer: q.answer,
        status: q.status,
        error: q.error,
      })),
    },
    { headers: { 'cache-control': 'no-store' } },
  );
}

/** Ask a follow-up. Jumps the queue and bypasses the usage ceiling. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!getTopic(id)) return Response.json({ error: 'Not found' }, { status: 404 });

  const { question } = (await req.json()) as { question?: string };
  if (!question?.trim()) {
    return Response.json({ error: 'A question is required' }, { status: 400 });
  }

  const qaId = askQuestion(id, question.trim());
  kickQueue();
  return Response.json({ ok: true, id: qaId });
}
