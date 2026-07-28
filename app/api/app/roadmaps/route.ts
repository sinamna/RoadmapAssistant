import { dueCountsByRoadmap, listRoadmaps } from '@/lib/queries';
import { kickQueue } from '@/lib/queue';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Sidebar payload: every roadmap with its progress and its own due count. */
export async function GET() {
  kickQueue();
  const due = dueCountsByRoadmap();

  return Response.json(
    {
      roadmaps: listRoadmaps().map((r) => ({
        id: r.id,
        title: r.title,
        summary: r.summary,
        done: r.done_count,
        total: r.topic_count,
        due: due[r.id] ?? 0,
      })),
    },
    { headers: { 'cache-control': 'no-store' } },
  );
}
