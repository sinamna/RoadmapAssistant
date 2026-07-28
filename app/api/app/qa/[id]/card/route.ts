import { getQATurn, saveCardFromQA } from '@/lib/queries';

export const runtime = 'nodejs';

/** Save a completed Q&A exchange as a review card, due immediately. */
export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const turn = getQATurn(id);
  if (!turn) return Response.json({ error: 'Not found' }, { status: 404 });
  if (turn.status !== 'done' || !turn.answer) {
    return Response.json({ error: 'Question not answered yet.' }, { status: 409 });
  }

  const cardId = saveCardFromQA(turn.topic_id, turn.question, turn.answer);
  return Response.json({ ok: true, saved: cardId !== null, alreadyExists: cardId === null });
}
