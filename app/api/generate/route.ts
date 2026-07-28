import { generateSkeleton } from '@/lib/agent/skeleton';
import { AgentError } from '@/lib/agent/client';
import { insertSkeleton } from '@/lib/queries';
import { kickQueue } from '@/lib/queue';

export const runtime = 'nodejs';
export const maxDuration = 600;

/**
 * Streams Stage A progress as SSE so the user sees the model working rather than
 * a spinner. On success the final event carries the new roadmap id and the
 * client navigates there; enrichment continues in the background.
 */
export async function POST(req: Request) {
  const { description } = (await req.json()) as { description?: string };
  if (!description?.trim()) {
    return Response.json({ error: 'Describe what you want to learn.' }, { status: 400 });
  }

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const send = (event: string, data: unknown) => {
        controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
      };

      // Client navigating away shouldn't leave the model running.
      const ac = new AbortController();
      req.signal.addEventListener('abort', () => ac.abort(), { once: true });

      try {
        send('status', { message: 'Designing the curriculum…' });

        const skeleton = await generateSkeleton(
          description.trim(),
          (e) => {
            if (e.type === 'tool') send('status', { message: `${e.name} ${e.detail}`.trim() });
          },
          ac.signal,
        );

        const topicCount = skeleton.phases.reduce((n, p) => n + p.topics.length, 0);
        send('status', {
          message: `Saving ${skeleton.phases.length} phases and ${topicCount} topics…`,
        });

        const id = insertSkeleton({ ...skeleton, prompt: description.trim() });
        kickQueue();

        send('done', { id, title: skeleton.title, topicCount });
      } catch (err) {
        const message =
          err instanceof AgentError
            ? err.message
            : `Generation failed: ${err instanceof Error ? err.message : String(err)}`;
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
