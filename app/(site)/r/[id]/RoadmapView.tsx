'use client';

import { useCallback, useEffect, useState } from 'react';
import dynamic from 'next/dynamic';
import ListView from '@/components/ListView';
import TopicDrawer from '@/components/TopicDrawer';
import { STATUS_META } from '@/components/status';
import type { Project, RoadmapDetail, TopicStatus } from '@/lib/types';

export type MasteryMap = Record<
  string,
  { cards: number; reviewed: number; due: number; lapses: number; score: number | null }
>;

// React Flow measures the DOM, so it can't be server-rendered.
const GraphCanvas = dynamic(() => import('@/components/GraphCanvas'), {
  ssr: false,
  loading: () => (
    <div className="flex h-[calc(100vh-13rem)] items-center justify-center rounded-xl border border-edge bg-panel text-sm text-muted">
      Laying out the graph…
    </div>
  ),
});

type Mode = 'graph' | 'list';

export default function RoadmapView({
  detail,
  mastery,
}: {
  detail: RoadmapDetail;
  mastery: MasteryMap;
}) {
  const [mode, setMode] = useState<Mode>('graph');
  const [busy, setBusy] = useState(false);

  async function regenerate(action: 'cards' | 'research') {
    const label = action === 'cards' ? 'regenerate all review cards' : 're-research every topic';
    if (!confirm(`This will ${label} for this roadmap in the background. Continue?`)) return;
    setBusy(true);
    const url =
      action === 'cards'
        ? `/api/app/roadmap/${detail.roadmap.id}/cards`
        : `/api/app/roadmap/${detail.roadmap.id}/reresearch`;
    await fetch(url, { method: 'POST' });
    setBusy(false);
  }
  const [topics, setTopics] = useState(detail.topics);
  const [projects, setProjects] = useState<Project[]>(detail.projects);
  const [openId, setOpenId] = useState<string | null>(null);

  // Remember the preferred view between visits.
  useEffect(() => {
    const saved = localStorage.getItem('roadmap-assistant:view');
    if (saved === 'list' || saved === 'graph') setMode(saved);
  }, []);
  const pickMode = (m: Mode) => {
    setMode(m);
    localStorage.setItem('roadmap-assistant:view', m);
  };

  // Topics arrive from the server with enrichment still in flight; poll until
  // every one has settled so resource counts appear without a manual refresh.
  const pending =
    topics.some((t) => t.enrich_status === 'pending' || t.enrich_status === 'running') ||
    projects.some((p) => p.gen_status === 'pending' || p.gen_status === 'running');
  useEffect(() => {
    if (!pending) return;
    const timer = setInterval(async () => {
      const res = await fetch(`/api/roadmaps/${detail.roadmap.id}/topics`);
      if (res.ok) {
        const data = await res.json();
        setTopics(data.topics);
        if (data.projects) setProjects(data.projects);
      }
    }, 6000);
    return () => clearInterval(timer);
  }, [pending, detail.roadmap.id]);

  const applyStatus = useCallback((id: string, status: TopicStatus) => {
    setTopics((ts) => ts.map((t) => (t.id === id ? { ...t, status } : t)));
  }, []);

  const toggleDone = useCallback(
    async (id: string, done: boolean) => {
      const status: TopicStatus = done ? 'done' : 'todo';
      applyStatus(id, status);
      await fetch('/api/progress', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ topicId: id, status }),
      });
    },
    [applyStatus],
  );

  const open = useCallback((id: string) => setOpenId(id), []);

  const toggleTask = useCallback(async (taskId: string, done: boolean) => {
    setProjects((ps) =>
      ps.map((p) => ({
        ...p,
        tasks: p.tasks.map((t) => (t.id === taskId ? { ...t, done: done ? 1 : 0 } : t)),
      })),
    );
    await fetch('/api/projects', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ taskId, done }),
    });
  }, []);

  const doneCount = topics.filter((t) => t.status === 'done').length;
  const pct = topics.length ? Math.round((doneCount / topics.length) * 100) : 0;

  return (
    <div className="space-y-5">
      <header className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{detail.roadmap.title}</h1>
          {detail.roadmap.summary && (
            <p className="mt-1.5 max-w-3xl text-sm text-muted">{detail.roadmap.summary}</p>
          )}
        </div>
        <details className="relative shrink-0">
          <summary className="cursor-pointer list-none rounded-md border border-edge px-3 py-1.5 text-sm text-muted hover:text-white">
            Regenerate ⌄
          </summary>
          <div className="absolute right-0 z-10 mt-1 w-56 rounded-lg border border-edge bg-panel py-1 text-sm shadow-xl">
            <button disabled={busy} onClick={() => regenerate('cards')} className="block w-full px-3 py-2 text-left hover:bg-edge disabled:opacity-50">
              ✨ All review cards
            </button>
            <div className="my-1 border-t border-edge" />
            <button disabled={busy} onClick={() => regenerate('research')} className="block w-full px-3 py-2 text-left hover:bg-edge disabled:opacity-50">
              🌐 Re-research all topics
            </button>
          </div>
        </details>
      </header>

      <div className="flex flex-wrap items-center gap-4">
        <div className="inline-flex rounded-lg border border-edge p-0.5">
          {(['graph', 'list'] as Mode[]).map((m) => (
            <button
              key={m}
              onClick={() => pickMode(m)}
              className={`rounded-md px-3 py-1 text-xs font-medium capitalize transition-colors ${
                mode === m ? 'bg-panel text-white' : 'text-muted hover:text-white'
              }`}
            >
              {m}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          <div className="h-1.5 w-32 overflow-hidden rounded-full bg-edge">
            <div className="h-full rounded-full bg-done" style={{ width: `${pct}%` }} />
          </div>
          <span className="text-xs tabular-nums text-muted">
            {doneCount}/{topics.length} done
          </span>
        </div>

        <div className="ml-auto flex items-center gap-3 text-[11px] text-muted">
          {(['todo', 'learning', 'done', 'skip'] as TopicStatus[]).map((s) => (
            <span key={s} className="flex items-center gap-1.5">
              <span className={`h-2 w-2 rounded-full ${STATUS_META[s].dot}`} />
              {STATUS_META[s].label}
            </span>
          ))}
          {pending && (
            <span className="flex items-center gap-1.5">
              <span className="h-2 w-2 animate-pulse rounded-full bg-core" />
              researching
            </span>
          )}
        </div>
      </div>

      {mode === 'graph' ? (
        <GraphCanvas
          topics={topics}
          edges={detail.edges}
          phases={detail.phases}
          onOpen={open}
        />
      ) : (
        <ListView
          phases={detail.phases}
          topics={topics}
          projects={projects}
          mastery={mastery}
          onOpen={open}
          onToggleDone={toggleDone}
          onToggleTask={toggleTask}
        />
      )}

      <TopicDrawer
        topicId={openId}
        onClose={() => setOpenId(null)}
        onStatusChange={applyStatus}
      />
    </div>
  );
}
