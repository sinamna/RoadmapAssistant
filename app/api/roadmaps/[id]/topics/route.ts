import { getRoadmapDetail } from '@/lib/queries';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Poll target for the roadmap view while background enrichment is in flight. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const detail = getRoadmapDetail(id);
  if (!detail) return Response.json({ error: 'Not found' }, { status: 404 });

  return Response.json({ topics: detail.topics, projects: detail.projects });
}
