import {
  getActiveFocusPlan,
  getDueCards,
  getDueCardsForRoadmap,
  getDueCardsForRoadmaps,
  getPracticeCards,
} from '@/lib/queries';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Cards to review. Scoped to one roadmap (`?roadmap=`), the active focus plan
 *  (`?focus=1`), or everything. With `?practice=1` it ignores the schedule and
 *  returns all cards in scope, for drilling when nothing is formally due. */
export async function GET(req: Request) {
  const params = new URL(req.url).searchParams;
  const roadmapId = params.get('roadmap');
  const focus = params.get('focus') === '1';
  const practice = params.get('practice') === '1';

  // Resolve the roadmap scope (empty = everything).
  const scope: string[] = focus
    ? (getActiveFocusPlan()?.roadmaps.map((r) => r.id) ?? [])
    : roadmapId
      ? [roadmapId]
      : [];

  let cards;
  if (practice) {
    cards = getPracticeCards(scope); // scope [] → nothing (practice needs a scope)
  } else if (focus) {
    cards = scope.length ? getDueCardsForRoadmaps(scope) : [];
  } else if (roadmapId) {
    cards = getDueCardsForRoadmap(roadmapId);
  } else {
    cards = getDueCards();
  }

  return Response.json(
    {
      cards: cards.map((c) => ({
        id: c.id,
        kind: c.kind,
        context: c.context ?? '',
        why: c.why ?? '',
        front: c.front,
        back: c.back,
        choices: c.choices,
        answerIdx: c.answer_idx,
        answerIdxs: c.answerIdxs,
        explanation: c.explanation,
        topicTitle: c.topic_title,
        roadmapTitle: c.roadmap_title,
      })),
    },
    { headers: { 'cache-control': 'no-store' } },
  );
}
