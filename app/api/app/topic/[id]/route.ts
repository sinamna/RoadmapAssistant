import {
  getLesson,
  getRoadmapMeta,
  getTopic,
  getTopicMastery,
  getTopicResources,
  getTopicStatus,
} from '@/lib/queries';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Topic detail for the native topic screen, including any generated lesson. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const topic = getTopic(id);
  if (!topic) return Response.json({ error: 'Not found' }, { status: 404 });

  const lesson = getLesson(id);
  const roadmap = getRoadmapMeta(topic.roadmap_id);

  return Response.json(
    {
      id: topic.id,
      title: topic.title,
      blurb: topic.blurb,
      importance: topic.importance,
      status: getTopicStatus(id),
      enrichStatus: topic.enrich_status,
      mastery: getTopicMastery(id),
      // "Why am I learning this" — ties the topic back to the original goal.
      roadmapId: topic.roadmap_id,
      roadmapTitle: roadmap?.title ?? '',
      goal: roadmap?.summary || roadmap?.prompt || '',
      // Null once a lesson exists — the lesson supersedes the short guide.
      guideMd: topic.guide_md,
      resources: getTopicResources(id).map((r) => ({
        id: r.id,
        kind: r.kind,
        title: r.title,
        url: r.url,
        source: r.source,
        durationMin: r.duration_min,
        why: r.why,
      })),
      lesson: lesson
        ? {
            status: lesson.status,
            contentMd: lesson.content_md,
            model: lesson.model,
            diagrams: lesson.diagrams,
            words: lesson.words,
            error: lesson.error,
            updatedAt: lesson.updated_at,
          }
        : null,
    },
    { headers: { 'cache-control': 'no-store' } },
  );
}
