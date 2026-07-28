import { configuredProxy } from '@/lib/agent/client';
import { countDue, listRoadmaps, nextUp, reviewDays } from '@/lib/queries';
import { ensureSocksBridge, parseSocks } from '@/lib/socks-bridge';
import { streakFrom } from '@/lib/srs';
import { queueStatus } from '@/lib/queue';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Everything the macOS app and its widget render, in one payload.
 *
 * Deliberately flat and small: the widget decodes this on a timeline refresh,
 * caches it, and must be able to draw from the cache alone when the server is
 * down. Anything added here has to be renderable offline.
 */
export async function GET() {
  // Same as /api/queue — bring the SOCKS bridge up so the reported routing is
  // the truth rather than "pending" until research happens to start.
  const proxy = configuredProxy();
  if (proxy && parseSocks(proxy)) await ensureSocksBridge(proxy);

  const roadmaps = listRoadmaps();
  const next = nextUp();
  const queue = queueStatus();
  const r = queue.routingInfo;

  const totalTopics = roadmaps.reduce((n, x) => n + x.topic_count, 0);
  const totalDone = roadmaps.reduce((n, x) => n + x.done_count, 0);

  return Response.json(
    {
      generatedAt: new Date().toISOString(),
      due: countDue(),
      streak: streakFrom(reviewDays()),
      topicsDone: totalDone,
      topicsTotal: totalTopics,
      nextUp: next
        ? {
            topicId: next.topic_id,
            title: next.topic_title,
            phase: next.phase_title,
            roadmapId: next.roadmap_id,
            roadmap: next.roadmap_title,
            ready: next.enriched === 1,
          }
        : null,
      roadmaps: roadmaps.map((x) => ({
        id: x.id,
        title: x.title,
        done: x.done_count,
        total: x.topic_count,
      })),
      research: {
        queued: queue.queued,
        paused: queue.paused,
        reason: queue.reason,
        message: queue.message,
        resumesAt: queue.resumesAt,
        utilization: queue.utilization,
        ceiling: queue.ceiling,
        current: queue.current
          ? {
              kind: queue.current.kind,
              title: queue.current.title,
              phase: queue.current.phase,
              roadmap: queue.current.roadmap,
              startedAt: queue.current.startedAt,
              step: queue.current.step,
            }
          : null,
      },
      routing: {
        enabled: r.enabled,
        proxy: r.proxy,
        kind: r.kind,
        bridged: r.bridged,
        problem: r.problem,
        summary: queue.routing,
      },
    },
    { headers: { 'cache-control': 'no-store' } },
  );
}
