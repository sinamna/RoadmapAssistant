import { appendExtension, getStructureForExtend } from '@/lib/queries';
import { generateExtension } from '@/lib/agent/extend';
import { AgentError } from '@/lib/agent/client';
import { kickQueue } from '@/lib/queue';

export const runtime = 'nodejs';
export const maxDuration = 300;

/**
 * Extends a roadmap. Streams SSE progress like generation does; on success the
 * new phases/topics are appended and queued for research. Existing content is
 * untouched — nothing is re-evaluated.
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { goal } = (await req.json()) as { goal?: string };

  const structure = getStructureForExtend(id);
  if (!structure) return Response.json({ error: 'Not found' }, { status: 404 });
  if (!goal?.trim()) return Response.json({ error: 'Describe what to add.' }, { status: 400 });

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const send = (event: string, data: unknown) =>
        controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));

      try {
        send('status', { message: 'Planning the extension…' });
        const ext = await generateExtension({
          roadmapTitle: structure.title,
          roadmapSummary: structure.summary,
          existingPhases: structure.phases,
          goal: goal.trim(),
        });

        const topicCount = ext.phases.reduce((n, p) => n + p.topics.length, 0);
        send('status', { message: `Adding ${ext.phases.length} phases, ${topicCount} topics…` });

        const added = appendExtension(id, { phases: ext.phases, edges: ext.edges });
        kickQueue();
        send('done', { added, phases: ext.phases.length });
      } catch (err) {
        const message =
          err instanceof AgentError ? err.message : `Extension failed: ${String(err)}`;
        send('error', { message });
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
    },
  });
}
