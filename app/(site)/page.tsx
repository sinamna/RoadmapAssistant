import Link from 'next/link';
import { countDue, listRoadmaps, reviewDays } from '@/lib/queries';
import { streakFrom } from '@/lib/srs';
import { kickQueue } from '@/lib/queue';

export const dynamic = 'force-dynamic';

export default function Home() {
  // Landing on the dashboard is a good moment to resume any enrichment that was
  // interrupted by a restart.
  kickQueue();

  const roadmaps = listRoadmaps();
  const due = countDue();
  const streak = streakFrom(reviewDays());

  return (
    <div className="space-y-8">
      <section className="grid gap-3 sm:grid-cols-3">
        <Stat label="Roadmaps" value={String(roadmaps.length)} />
        <Stat label="Due for review" value={String(due)} accent={due > 0} href="/review" />
        <Stat label="Day streak" value={streak > 0 ? `${streak}` : '—'} />
      </section>

      <section>
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-muted">Your roadmaps</h2>
          <Link
            href="/new"
            className="rounded-md bg-core px-3 py-1.5 text-sm font-semibold text-ink transition-opacity hover:opacity-90"
          >
            + New roadmap
          </Link>
        </div>

        {roadmaps.length === 0 ? (
          <div className="rounded-xl border border-dashed border-edge px-6 py-14 text-center">
            <p className="text-muted">No roadmaps yet.</p>
            <p className="mt-1 text-sm text-muted">
              Describe something you want to learn and Claude will break it into phases, find real
              resources, and set up review cards.
            </p>
            <Link
              href="/new"
              className="mt-5 inline-block rounded-md bg-core px-4 py-2 text-sm font-semibold text-ink"
            >
              Create your first roadmap
            </Link>
          </div>
        ) : (
          <ul className="grid gap-3 sm:grid-cols-2">
            {roadmaps.map((r) => {
              const pct = r.topic_count ? Math.round((r.done_count / r.topic_count) * 100) : 0;
              return (
                <li key={r.id}>
                  <Link
                    href={`/r/${r.id}`}
                    className="block rounded-xl border border-edge bg-panel p-4 transition-colors hover:border-muted"
                  >
                    <h3 className="font-semibold">{r.title}</h3>
                    <p className="mt-1 line-clamp-2 text-sm text-muted">{r.summary}</p>
                    <div className="mt-4 flex items-center gap-3">
                      <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-edge">
                        <div className="h-full rounded-full bg-done" style={{ width: `${pct}%` }} />
                      </div>
                      <span className="shrink-0 text-xs tabular-nums text-muted">
                        {r.done_count}/{r.topic_count}
                      </span>
                    </div>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}

function Stat({
  label,
  value,
  accent,
  href,
}: {
  label: string;
  value: string;
  accent?: boolean;
  href?: string;
}) {
  const body = (
    <div className="rounded-xl border border-edge bg-panel px-4 py-3">
      <div className="text-xs uppercase tracking-wide text-muted">{label}</div>
      <div className={`mt-1 text-2xl font-semibold ${accent ? 'text-core' : ''}`}>{value}</div>
    </div>
  );
  return href ? (
    <Link href={href} className="transition-colors [&>div]:hover:border-muted">
      {body}
    </Link>
  ) : (
    body
  );
}
