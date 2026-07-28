'use client';

import { useState } from 'react';
import ReactMarkdown from 'react-markdown';
import type { Project } from '@/lib/types';

/**
 * The practice build that closes a phase. Rendered at the end of its section so
 * it reads as "…and now go make something with all that".
 */
export default function ProjectCard({
  project,
  onToggleTask,
}: {
  project: Project;
  onToggleTask: (taskId: string, done: boolean) => void;
}) {
  const [open, setOpen] = useState(false);

  const pending = project.gen_status === 'pending' || project.gen_status === 'running';
  const failed = project.gen_status === 'failed';
  const done = project.tasks.filter((t) => t.done).length;
  const total = project.tasks.length;
  const complete = total > 0 && done === total;

  if (pending) {
    return (
      <div className="mt-3 flex items-center gap-2.5 rounded-lg border border-dashed border-edge bg-panel/50 px-3.5 py-3 text-sm text-muted">
        <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-core" />
        Designing a practice project for this phase…
      </div>
    );
  }

  if (failed) {
    return (
      <div className="mt-3 rounded-lg border border-dashed border-edge bg-panel/50 px-3.5 py-3 text-sm">
        <span className="text-muted">Couldn&apos;t design a project for this phase.</span>
        {project.gen_error && (
          <p className="mt-1 text-xs text-muted/70">{project.gen_error}</p>
        )}
      </div>
    );
  }

  return (
    <div
      className={`mt-3 overflow-hidden rounded-xl border bg-panel transition-colors ${
        complete ? 'border-done/50' : 'border-core/35'
      }`}
    >
      <button
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-start gap-3 px-4 py-3 text-left"
      >
        <span className="mt-0.5 text-base leading-none">{complete ? '✅' : '🔨'}</span>
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-baseline gap-x-2">
            <span className="text-[10px] font-semibold uppercase tracking-wide text-core">
              Practice project
            </span>
            {project.est_hours != null && (
              <span className="text-[10px] text-muted">~{project.est_hours}h</span>
            )}
          </span>
          <span className="mt-0.5 block text-sm font-semibold">{project.title}</span>
          {project.pitch && (
            <span className="mt-0.5 block text-xs leading-relaxed text-muted">{project.pitch}</span>
          )}
        </span>
        <span className="flex shrink-0 items-center gap-2">
          {total > 0 && (
            <span
              className={`text-xs tabular-nums ${complete ? 'text-done' : 'text-muted'}`}
            >
              {done}/{total}
            </span>
          )}
          <span className={`text-muted transition-transform ${open ? 'rotate-90' : ''}`}>›</span>
        </span>
      </button>

      {total > 0 && (
        <div className="h-0.5 bg-edge">
          <div
            className={`h-full transition-[width] ${complete ? 'bg-done' : 'bg-core'}`}
            style={{ width: `${total ? (done / total) * 100 : 0}%` }}
          />
        </div>
      )}

      {open && (
        <div className="border-t border-edge px-4 py-4">
          {project.brief_md && (
            <div className="prose-guide mb-4 text-sm">
              <ReactMarkdown>{project.brief_md}</ReactMarkdown>
            </div>
          )}

          <h4 className="mb-2 text-[10px] font-semibold uppercase tracking-wide text-muted">
            Checklist
          </h4>
          <ul className="space-y-2">
            {project.tasks.map((t, i) => (
              <li key={t.id} className="flex gap-2.5">
                <input
                  type="checkbox"
                  checked={t.done === 1}
                  onChange={(e) => onToggleTask(t.id, e.target.checked)}
                  aria-label={t.text}
                  className="mt-0.5 h-3.5 w-3.5 shrink-0 cursor-pointer accent-[#f7c948]"
                />
                <span className="min-w-0 flex-1">
                  <span
                    className={`block text-sm leading-snug ${
                      t.done === 1 ? 'text-muted line-through' : ''
                    }`}
                  >
                    <span className="mr-1.5 text-[10px] tabular-nums text-muted">{i + 1}.</span>
                    {t.text}
                  </span>
                  {t.hint && t.done !== 1 && (
                    <span className="mt-0.5 block text-xs leading-relaxed text-muted/80">
                      ↳ {t.hint}
                    </span>
                  )}
                </span>
              </li>
            ))}
          </ul>

          {project.stretch && (
            <p className="mt-4 border-t border-edge pt-3 text-xs leading-relaxed text-muted">
              <span className="font-semibold text-core">Stretch · </span>
              {project.stretch}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
