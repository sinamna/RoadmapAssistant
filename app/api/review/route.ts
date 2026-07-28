import { countDue, getDueCards, getReview, saveReview } from '@/lib/queries';
import { nextSchedule } from '@/lib/srs';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  return Response.json({ cards: getDueCards(), due: countDue() });
}

export async function POST(req: Request) {
  const { cardId, grade } = (await req.json()) as { cardId?: string; grade?: number };

  if (!cardId || typeof grade !== 'number' || grade < 0 || grade > 5) {
    return Response.json({ error: 'cardId and a grade of 0-5 are required' }, { status: 400 });
  }

  const current = getReview(cardId);
  if (!current) return Response.json({ error: 'Not found' }, { status: 404 });

  const next = nextSchedule({ ...current }, grade);
  saveReview({ ...next, card_id: cardId }, grade);

  return Response.json({ ok: true, interval_days: next.interval_days, due_at: next.due_at });
}
