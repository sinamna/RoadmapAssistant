import {
  getRoadmapDetail,
  getRoadmapLessonStates,
  getRoadmapMastery,
  dueCountsByRoadmap,
} from '@/lib/queries';
import { layoutGraph, NODE_H, NODE_W } from '@/lib/layout';
import { kickQueue } from '@/lib/queue';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Everything the native roadmap screen needs, including **pre-computed graph
 * positions**.
 *
 * The layout is done here rather than in Swift because dagre already lives on
 * this side and re-implementing a layered graph layout natively would be a lot
 * of code for no benefit. The app just draws nodes at the given points inside a
 * ScrollView, which is what makes the graph scroll to full height instead of
 * only zooming.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const detail = getRoadmapDetail(id);
  if (!detail) return Response.json({ error: 'Not found' }, { status: 404 });

  kickQueue();

  const lessons = new Map(getRoadmapLessonStates(id).map((l) => [l.topic_id, l]));
  const mastery = getRoadmapMastery(id);
  const { positions, width, height } = layoutGraph(detail.topics, detail.edges, detail.phases);

  return Response.json(
    {
      roadmap: {
        id: detail.roadmap.id,
        title: detail.roadmap.title,
        summary: detail.roadmap.summary,
        due: dueCountsByRoadmap()[id] ?? 0,
      },
      phases: detail.phases.map((p) => ({
        id: p.id,
        idx: p.idx,
        title: p.title,
        summary: p.summary,
      })),
      topics: detail.topics.map((t) => {
        const lesson = lessons.get(t.id);
        const pos = positions.get(t.id);
        return {
          id: t.id,
          phaseId: t.phase_id,
          idx: t.idx,
          title: t.title,
          blurb: t.blurb,
          importance: t.importance,
          status: t.status,
          enrichStatus: t.enrich_status,
          resourceCount: t.resource_count,
          // Lesson state drives both the sort-to-top and the accent colour.
          lessonStatus: lesson?.status ?? null,
          lessonDiagrams: lesson?.diagrams ?? 0,
          lessonWords: lesson?.words ?? 0,
          // Real understanding from review performance, not just the checkbox.
          mastery: mastery[t.id] ?? { cards: 0, reviewed: 0, due: 0, lapses: 0, score: null },
          x: pos?.x ?? 0,
          y: pos?.y ?? 0,
        };
      }),
      edges: detail.edges.map((e) => ({ from: e.from_topic_id, to: e.to_topic_id })),
      projects: detail.projects.map((p) => ({
        id: p.id,
        phaseId: p.phase_id,
        title: p.title,
        pitch: p.pitch,
        briefMd: p.brief_md,
        estHours: p.est_hours,
        stretch: p.stretch,
        status: p.gen_status,
        tasks: p.tasks.map((t) => ({
          id: t.id,
          idx: t.idx,
          text: t.text,
          hint: t.hint,
          done: t.done === 1,
        })),
      })),
      graph: { width, height, nodeWidth: NODE_W, nodeHeight: NODE_H },
    },
    { headers: { 'cache-control': 'no-store' } },
  );
}
