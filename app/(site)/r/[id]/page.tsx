import { notFound } from 'next/navigation';
import { getRoadmapDetail, getRoadmapMastery } from '@/lib/queries';
import { kickQueue } from '@/lib/queue';
import RoadmapView from './RoadmapView';

export const dynamic = 'force-dynamic';

export default async function RoadmapPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const detail = getRoadmapDetail(id);
  if (!detail) notFound();

  // Opening a roadmap resumes any enrichment left over from a previous run.
  kickQueue();

  return <RoadmapView detail={detail} mastery={getRoadmapMastery(id)} />;
}
