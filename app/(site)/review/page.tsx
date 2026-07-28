import { getRoadmapMeta } from '@/lib/queries';
import ReviewSession from './ReviewSession';

export const dynamic = 'force-dynamic';

/** Review, scoped by query: ?roadmap=<id>, ?focus=1, or unscoped (everything). */
export default async function ReviewPage({
  searchParams,
}: {
  searchParams: Promise<{ roadmap?: string; focus?: string }>;
}) {
  const sp = await searchParams;
  const roadmapId = sp.roadmap ?? null;
  const focus = sp.focus === '1';

  let title = 'All roadmaps';
  if (focus) title = 'the focus plan';
  else if (roadmapId) title = getRoadmapMeta(roadmapId)?.title ?? 'Roadmap';

  return <ReviewSession roadmapId={roadmapId} focus={focus} title={title} />;
}
