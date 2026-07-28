import { getTopic, setTopicStatus } from '@/lib/queries';
import type { TopicStatus } from '@/lib/types';

export const runtime = 'nodejs';

const VALID: TopicStatus[] = ['todo', 'learning', 'done', 'skip'];

export async function POST(req: Request) {
  const { topicId, status } = (await req.json()) as { topicId?: string; status?: TopicStatus };

  if (!topicId || !status || !VALID.includes(status)) {
    return Response.json({ error: 'topicId and a valid status are required' }, { status: 400 });
  }
  if (!getTopic(topicId)) return Response.json({ error: 'Not found' }, { status: 404 });

  // Marking done wakes this topic's review cards; see setTopicStatus.
  setTopicStatus(topicId, status);
  return Response.json({ ok: true, status });
}
