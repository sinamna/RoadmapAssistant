import Link from 'next/link';
import { getTodaySession, getFocusToday } from '@/lib/queries';
import { kickQueue } from '@/lib/queue';

export const dynamic = 'force-dynamic';

/** The daily landing — mirrors the native app's Today screen. */
export default function TodayPage() {
  kickQueue();
  const s = getTodaySession();
  const focus = getFocusToday();

  const empty =
    s.due === 0 && !s.nextTopic && !s.project && s.shaky.length === 0 && !focus.plan;

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <div className="flex items-end justify-between">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Today</h1>
          <p className="text-sm text-muted">Your session for right now.</p>
        </div>
        {s.streak > 0 && (
          <span className="rounded-full bg-core/15 px-3 py-1.5 text-sm font-semibold text-core">
            🔥 {s.streak} day{s.streak === 1 ? '' : 's'}
          </span>
        )}
      </div>

      {focus.plan ? <FocusCard focus={focus} /> : <SetUpFocus />}

      {/* Reviews */}
      <Card tint={s.due > 0 ? 'core' : 'edge'} href={s.due > 0 ? '/review' : undefined}>
        <Row
          icon="🗂"
          title={s.due > 0 ? `${s.due} review${s.due === 1 ? '' : 's'} due` : 'No reviews due'}
          sub={
            s.due > 0
              ? 'Retrieval is where memory sticks — clear these first.'
              : "You're caught up. Cards return on their own schedule."
          }
          chevron={s.due > 0}
        />
      </Card>

      {s.nextTopic && (
        <Card tint="purple" href={`/r/${s.nextTopic.roadmapId}`}>
          <Row
            icon="✨"
            label="LEARN NEXT"
            labelColor="text-purple-300"
            title={s.nextTopic.title}
            sub={`${s.nextTopic.reason} · ${s.nextTopic.roadmapTitle}`}
            chevron
          />
        </Card>
      )}

      {s.project && (
        <Card tint="core" href={`/r/${s.project.roadmapId}`}>
          <Row
            icon="🔨"
            label="BUILD IT"
            labelColor="text-core"
            title={s.project.title}
            sub={`${Math.round(s.project.phaseDoneFraction * 100)}% through the phase · ${s.project.done}/${s.project.total} tasks`}
            chevron
          />
        </Card>
      )}

      {s.shaky.length > 0 && (
        <div className="space-y-2">
          <h2 className="flex items-center gap-2 text-sm font-semibold text-red-300">
            ⚠ Worth revisiting
          </h2>
          <p className="text-xs text-muted">You&apos;ve studied these but they&apos;re not sticking yet.</p>
          <ul className="space-y-2">
            {s.shaky.map((t) => (
              <li key={t.topicId}>
                <Link
                  href={`/r/${t.roadmapId}`}
                  className="flex items-center gap-3 rounded-lg border border-edge bg-panel px-3 py-2.5 transition-colors hover:border-muted"
                >
                  <Meter value={t.score} />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm">{t.title}</div>
                    <div className="truncate text-xs text-muted">{t.roadmapTitle}</div>
                  </div>
                  {t.due > 0 && (
                    <span className="rounded-full bg-core px-2 py-0.5 text-xs font-semibold text-ink">
                      {t.due}
                    </span>
                  )}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}

      {empty && (
        <div className="rounded-xl border border-dashed border-edge px-6 py-14 text-center text-muted">
          Nothing queued. <Link href="/" className="text-core underline">Open a roadmap</Link> to keep going.
        </div>
      )}
    </div>
  );
}

function FocusCard({ focus }: { focus: ReturnType<typeof getFocusToday> }) {
  const plan = focus.plan!;
  const name = plan.name || plan.roadmaps.map((r) => r.title).join(' · ');
  return (
    <div className="rounded-xl border border-core/30 bg-core/[0.06] p-4">
      <div className="flex items-start justify-between">
        <div>
          <div className="text-[10px] font-semibold uppercase tracking-wide text-core">Focus plan</div>
          <div className="font-semibold">{name}</div>
          <div className="text-xs text-muted">
            {plan.topicsPerDay} topic{plan.topicsPerDay === 1 ? '' : 's'}/day · {focus.overallDone}/
            {focus.overallTotal} done{focus.daysLeft != null ? ` · ${focus.daysLeft} days left` : ''}
          </div>
        </div>
        <Link href="/focus" className="text-xs text-muted hover:text-white">
          Manage
        </Link>
      </div>

      <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-edge">
        <div
          className="h-full bg-core"
          style={{ width: `${focus.overallTotal ? (focus.overallDone / focus.overallTotal) * 100 : 0}%` }}
        />
      </div>

      <div className="mt-3 flex items-center justify-between text-sm">
        <span className="font-medium">
          {focus.remaining === 0 ? `Today's ${focus.target} done — nice.` : `Today: ${focus.doneToday}/${focus.target} topics`}
        </span>
        {focus.dueCards > 0 && (
          <Link href="/review?focus=1" className="text-xs font-medium text-core hover:underline">
            {focus.dueCards} to review
          </Link>
        )}
      </div>

      {focus.todayTopics.length > 0 && (
        <ul className="mt-3 space-y-1.5">
          {focus.todayTopics.map((t) => (
            <li key={t.topicId}>
              <Link
                href={`/r/${t.roadmapId}`}
                className="flex items-center gap-2 rounded-lg bg-ink/40 px-3 py-2 text-sm transition-colors hover:bg-ink/70"
              >
                <span className={t.hasLesson ? 'text-purple-300' : 'text-muted'}>
                  {t.status === 'done' ? '✓' : t.hasLesson ? '📖' : '○'}
                </span>
                <span className={`min-w-0 flex-1 truncate ${t.status === 'done' ? 'text-muted line-through' : ''}`}>
                  {t.title}
                </span>
                {!t.ready && <span className="text-xs text-muted/70">researching…</span>}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function SetUpFocus() {
  return (
    <Link
      href="/focus"
      className="flex items-center gap-3 rounded-xl border border-core/30 bg-core/[0.05] p-4 transition-colors hover:bg-core/10"
    >
      <span className="text-xl">🎯</span>
      <div className="flex-1">
        <div className="font-semibold">Start a Focus Plan</div>
        <div className="text-xs text-muted">
          Pick a roadmap or two and a daily pace. Get today&apos;s topics and their reviews here.
        </div>
      </div>
      <span className="text-muted">›</span>
    </Link>
  );
}

/* ---- small presentational bits ---- */

function Card({
  children,
  tint,
  href,
}: {
  children: React.ReactNode;
  tint: 'core' | 'purple' | 'edge';
  href?: string;
}) {
  const ring =
    tint === 'core' ? 'border-core/30' : tint === 'purple' ? 'border-purple-500/30' : 'border-edge';
  const inner = <div className={`rounded-xl border ${ring} bg-panel p-4`}>{children}</div>;
  return href ? (
    <Link href={href} className="block transition-opacity hover:opacity-90">
      {inner}
    </Link>
  ) : (
    inner
  );
}

function Row({
  icon,
  label,
  labelColor,
  title,
  sub,
  chevron,
}: {
  icon: string;
  label?: string;
  labelColor?: string;
  title: string;
  sub: string;
  chevron?: boolean;
}) {
  return (
    <div className="flex items-center gap-3">
      <span className="text-xl">{icon}</span>
      <div className="min-w-0 flex-1">
        {label && <div className={`text-[10px] font-semibold uppercase tracking-wide ${labelColor}`}>{label}</div>}
        <div className="font-semibold">{title}</div>
        <div className="text-xs text-muted">{sub}</div>
      </div>
      {chevron && <span className="text-muted">›</span>}
    </div>
  );
}

function Meter({ value }: { value: number }) {
  const pct = Math.max(6, Math.min(100, value * 100));
  const color = value >= 0.7 ? 'bg-green-500' : value >= 0.4 ? 'bg-core' : 'bg-red-500';
  return (
    <div className="h-1.5 w-10 shrink-0 overflow-hidden rounded-full bg-edge">
      <div className={`h-full ${color}`} style={{ width: `${pct}%` }} />
    </div>
  );
}
