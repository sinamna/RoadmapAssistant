import {
  deleteFocusPlan,
  getFocusToday,
  listFocusPlanSummaries,
  upsertFocusPlan,
  type FocusRoadmap,
} from '@/lib/queries';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function payload() {
  return { today: getFocusToday(), plans: listFocusPlanSummaries() };
}

/** Today's session for the active plan + all plans (for the switcher). */
export async function GET() {
  return Response.json(payload(), { headers: { 'cache-control': 'no-store' } });
}

/** Create (no id) or update (with id) a plan. A new plan becomes active. Body:
 *  { id?, name?, roadmaps: [{id, weight}], topicsPerDay, startDate?, endDate? } */
export async function PUT(req: Request) {
  let body: {
    id?: unknown;
    name?: unknown;
    roadmaps?: unknown;
    topicsPerDay?: unknown;
    startDate?: unknown;
    endDate?: unknown;
  };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return Response.json({ error: 'Invalid JSON body.' }, { status: 400 });
  }

  const roadmaps: FocusRoadmap[] = Array.isArray(body.roadmaps)
    ? body.roadmaps
        .map((x): FocusRoadmap | null => {
          const o = x as { id?: unknown; weight?: unknown };
          if (o && typeof o.id === 'string') {
            return { id: o.id, weight: typeof o.weight === 'number' ? o.weight : 1 };
          }
          return null;
        })
        .filter((x): x is FocusRoadmap => x !== null)
    : [];

  if (roadmaps.length === 0) {
    return Response.json({ error: 'Pick at least one roadmap.' }, { status: 400 });
  }

  const ymd = (v: unknown): string | null =>
    typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null;

  upsertFocusPlan({
    id: typeof body.id === 'string' ? body.id : undefined,
    name: typeof body.name === 'string' ? body.name : '',
    roadmaps,
    topicsPerDay: typeof body.topicsPerDay === 'number' ? body.topicsPerDay : 2,
    startDate: ymd(body.startDate),
    endDate: ymd(body.endDate),
  });

  return Response.json(payload(), { headers: { 'cache-control': 'no-store' } });
}

/** Delete a plan by ?id=. */
export async function DELETE(req: Request) {
  const id = new URL(req.url).searchParams.get('id');
  if (!id) return Response.json({ error: 'id required' }, { status: 400 });
  deleteFocusPlan(id);
  return Response.json(payload(), { headers: { 'cache-control': 'no-store' } });
}
