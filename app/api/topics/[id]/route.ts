import { getTopic, getTopicResources, getTopicStatus } from '@/lib/queries';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Topic detail for the drawer: guide, resources, and current status. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const topic = getTopic(id);
  if (!topic) return Response.json({ error: 'Not found' }, { status: 404 });

  return Response.json({
    topic,
    resources: getTopicResources(id),
    status: getTopicStatus(id),
  });
}
