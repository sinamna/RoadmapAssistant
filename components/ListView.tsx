'use client';

import type { Phase, Project, TopicWithStatus } from '@/lib/types';
import type { MasteryMap } from '@/app/(site)/r/[id]/RoadmapView';
import ProjectCard from './ProjectCard';
import { STATUS_META } from './status';

/** A compact mastery meter — real understanding from review performance. */
function MasteryBar({ m, done }: { m: MasteryMap[string] | undefined; done: boolean }) {
  // Level: solid (green), learning (amber), shaky (red), or nothing yet.
  const score = m?.score ?? 0;
  const reviewed = m?.reviewed ?? 0;
  let color = '';
  if (reviewed > 0 && score >= 0.7) color = 'bg-green-500';
  else if (reviewed > 0 && score >= 0.4) color = 'bg-core';
  else if (reviewed > 0) color = 'bg-red-500';
  else if (done) color = 'bg-red-500'; // marked done but never reviewed = shaky
  if (!color) return null;
  const pct = Math.max(8, Math.min(100, (reviewed > 0 ? score : 0) * 100));
  return (
    <div className="h-1.5 w-9 shrink-0 overflow-hidden rounded-full bg-edge" title="Mastery from reviews">
      <div className={`h-full ${color}`} style={{ width: `${pct}%` }} />
    </div>
  );
}

export default function ListView({
  phases,
  topics,
  projects,
  mastery,
  onOpen,
  onToggleDone,
  onToggleTask,
}: {
  phases: Phase[];
  topics: TopicWithStatus[];
  projects: Project[];
  mastery: MasteryMap;
  onOpen: (id: string) => void;
  onToggleDone: (id: string, done: boolean) => void;
  onToggleTask: (taskId: string, done: boolean) => void;
}) {
  return (
    <div className="space-y-8">
      {phases.map((phase, i) => {
        const items = topics.filter((t) => t.phase_id === phase.id);
        const project = projects.find((p) => p.phase_id === phase.id);
        const done = items.filter((t) => t.status === 'done').length;
        const pct = items.length ? Math.round((done / items.length) * 100) : 0;

        return (
          <section key={phase.id}>
            <div className="mb-3 flex items-baseline gap-3">
              <span className="text-xs font-semibold tabular-nums text-core">
                {String(i + 1).padStart(2, '0')}
              </span>
              <h2 className="font-semibold tracking-tight">{phase.title}</h2>
              <div className="h-1 w-24 overflow-hidden rounded-full bg-edge">
                <div className="h-full rounded-full bg-done" style={{ width: `${pct}%` }} />
              </div>
              <span className="text-xs tabular-nums text-muted">
                {done}/{items.length}
              </span>
            </div>
            {phase.summary && <p className="mb-3 max-w-2xl text-sm text-muted">{phase.summary}</p>}

            <ul className="space-y-1.5">
              {items.map((t) => {
                const meta = STATUS_META[t.status];
                return (
                  <li
                    key={t.id}
                    className={`flex items-center gap-3 rounded-lg border bg-panel px-3 py-2.5 transition-colors hover:border-muted ${meta.ring} ${
                      t.importance === 'optional' ? 'border-dashed' : ''
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={t.status === 'done'}
                      onChange={(e) => onToggleDone(t.id, e.target.checked)}
                      aria-label={`Mark ${t.title} as done`}
                      className="h-4 w-4 shrink-0 cursor-pointer accent-[#3fb950]"
                    />
                    <button onClick={() => onOpen(t.id)} className="min-w-0 flex-1 text-left">
                      <span
                        className={`block text-sm font-medium ${
                          t.status === 'done'
                            ? 'text-muted line-through'
                            : t.status === 'skip'
                              ? 'text-optional line-through'
                              : ''
                        }`}
                      >
                        {t.title}
                        {t.importance === 'optional' && (
                          <span className="ml-2 rounded border border-edge px-1.5 py-0.5 text-[10px] uppercase tracking-wide text-optional">
                            optional
                          </span>
                        )}
                      </span>
                      {t.blurb && <span className="mt-0.5 block truncate text-xs text-muted">{t.blurb}</span>}
                    </button>
                    <MasteryBar m={mastery[t.id]} done={t.status === 'done'} />
                    <span className="shrink-0 text-[10px] uppercase tracking-wide text-muted">
                      {t.enrich_status === 'done'
                        ? `${t.resource_count} res`
                        : t.enrich_status === 'failed'
                          ? 'retry'
                          : '···'}
                    </span>
                  </li>
                );
              })}
            </ul>

            {project && <ProjectCard project={project} onToggleTask={onToggleTask} />}
          </section>
        );
      })}
    </div>
  );
}
