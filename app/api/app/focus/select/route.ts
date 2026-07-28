import {
  getFocusToday,
  listFocusPlanSummaries,
  setActiveFocusPlan,
} from '@/lib/queries';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Switch the active focus plan: { id }. */
export async function POST(req: Request) {
  let id: unknown;
  try {
    ({ id } = (await req.json()) as { id?: unknown });
  } catch {
    return Response.json({ error: 'Invalid JSON body.' }, { status: 400 });
  }
  if (typeof id !== 'string') return Response.json({ error: 'id required' }, { status: 400 });

  setActiveFocusPlan(id);
  return Response.json(
    { today: getFocusToday(), plans: listFocusPlanSummaries() },
    { headers: { 'cache-control': 'no-store' } },
  );
}
