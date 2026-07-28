'use client';

import { useEffect, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import type { TopicStatus } from '@/lib/types';
import { RESOURCE_ICON, STATUS_META, STATUS_ORDER } from './status';

interface AppResource {
  id: string; kind: string; title: string; url: string;
  source: string; durationMin: number | null; why: string;
}
interface Mastery { cards: number; reviewed: number; due: number; lapses: number; score: number | null }
interface Lesson { status: string; model: string; diagrams: number; words: number; error: string | null }
interface Detail {
  id: string; title: string; blurb: string; importance: string; status: TopicStatus;
  enrichStatus: string; mastery: Mastery; roadmapId: string; roadmapTitle: string; goal: string;
  guideMd: string | null; resources: AppResource[]; lesson: Lesson | null;
}

function masteryStyle(m: Mastery, status: TopicStatus) {
  const score = m.score ?? 0;
  if (m.reviewed > 0 && score >= 0.7) return { label: 'solid', bar: 'bg-green-500', text: 'text-green-400' };
  if (m.reviewed > 0 && score >= 0.4) return { label: 'learning', bar: 'bg-core', text: 'text-core' };
  if (m.reviewed > 0) return { label: 'shaky', bar: 'bg-red-500', text: 'text-red-400' };
  if (status === 'done') return { label: 'shaky', bar: 'bg-red-500', text: 'text-red-400' };
  return null;
}

export default function TopicDrawer({
  topicId,
  onClose,
  onStatusChange,
}: {
  topicId: string | null;
  onClose: () => void;
  onStatusChange: (id: string, status: TopicStatus) => void;
}) {
  const [detail, setDetail] = useState<Detail | null>(null);
  const [loading, setLoading] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  useEffect(() => {
    if (!topicId) return;
    setDetail(null);
    setNote(null);
    setLoading(true);

    let cancelled = false;
    const load = async () => {
      const res = await fetch(`/api/app/topic/${topicId}`, { cache: 'no-store' });
      if (cancelled || !res.ok) return;
      const data = (await res.json()) as Detail;
      if (cancelled) return;
      setDetail(data);
      setLoading(false);
      return data;
    };
    void load();

    const timer = setInterval(async () => {
      const data = await load();
      const busy = data && (data.enrichStatus === 'pending' || data.enrichStatus === 'running'
        || data.lesson?.status === 'pending' || data.lesson?.status === 'running');
      if (data && !busy) clearInterval(timer);
    }, 5000);

    return () => { cancelled = true; clearInterval(timer); };
  }, [topicId]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  if (!topicId) return null;

  const setStatus = async (status: TopicStatus) => {
    setDetail((d) => (d ? { ...d, status } : d));
    onStatusChange(topicId, status);
    await fetch('/api/progress', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ topicId, status }),
    });
  };

  const post = async (path: string, msg: string) => {
    setNote(msg);
    await fetch(path, { method: 'POST' });
  };

  const enrich = detail?.enrichStatus;
  const working = enrich === 'pending' || enrich === 'running';
  const lesson = detail?.lesson;
  const mstyle = detail ? masteryStyle(detail.mastery, detail.status) : null;

  return (
    <>
      <div className="fixed inset-0 z-40 bg-black/50 backdrop-blur-[1px]" onClick={onClose} aria-hidden />
      <aside className="fixed right-0 top-0 z-50 flex h-full w-full max-w-xl flex-col border-l border-edge bg-ink shadow-2xl">
        <header className="flex items-start gap-3 border-b border-edge px-6 py-4">
          <div className="min-w-0 flex-1">
            <h2 className="text-lg font-semibold leading-tight">{detail?.title ?? '…'}</h2>
            {detail?.blurb && <p className="mt-1 text-sm text-muted">{detail.blurb}</p>}
          </div>
          <button onClick={onClose} aria-label="Close" className="rounded p-1 text-muted transition-colors hover:bg-panel hover:text-white">✕</button>
        </header>

        {/* Status + Regenerate */}
        <div className="flex flex-wrap items-center gap-1.5 border-b border-edge px-6 py-3">
          {STATUS_ORDER.map((s) => {
            const active = detail?.status === s;
            return (
              <button key={s} onClick={() => setStatus(s)}
                className={`flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium transition-colors ${
                  active ? `${STATUS_META[s].ring} ${STATUS_META[s].text} bg-panel` : 'border-edge text-muted hover:text-white'
                }`}>
                <span className={`h-1.5 w-1.5 rounded-full ${STATUS_META[s].dot}`} />
                {STATUS_META[s].label}
              </button>
            );
          })}
          <details className="relative ml-auto">
            <summary className="cursor-pointer list-none rounded-md border border-edge px-2.5 py-1 text-xs text-muted hover:text-white">Regenerate ⌄</summary>
            <div className="absolute right-0 z-10 mt-1 w-52 rounded-lg border border-edge bg-panel py-1 text-xs shadow-xl">
              <button onClick={() => post(`/api/app/topic/${topicId}/enrich`, 'Re-researching this topic…')} className="block w-full px-3 py-2 text-left hover:bg-edge">🌐 Re-research this topic</button>
              <button onClick={() => post(`/api/app/topic/${topicId}/cards`, 'Regenerating review cards…')} className="block w-full px-3 py-2 text-left hover:bg-edge">✨ Regenerate review cards</button>
            </div>
          </details>
        </div>

        <div className="flex-1 overflow-y-auto px-6 py-5">
          {loading && !detail && <p className="text-sm text-muted">Loading…</p>}

          {note && <div className="mb-4 rounded-lg border border-edge bg-panel px-4 py-2.5 text-sm text-muted">{note} It runs in the background.</div>}

          {detail?.goal && (
            <div className="mb-5 rounded-lg border border-core/20 bg-core/[0.06] px-4 py-3">
              <div className="text-[10px] font-semibold uppercase tracking-wide text-muted">Why you&apos;re learning this</div>
              <p className="mt-0.5 text-xs text-muted">{detail.goal}</p>
            </div>
          )}

          {mstyle && detail && (
            <div className="mb-5 flex items-center gap-3 rounded-lg border border-edge bg-panel px-4 py-2.5 text-sm">
              <span className={`font-medium ${mstyle.text}`}>Mastery: {mstyle.label}</span>
              <div className="h-1.5 w-24 overflow-hidden rounded-full bg-edge">
                <div className={`h-full ${mstyle.bar}`} style={{ width: `${Math.max(8, (detail.mastery.score ?? 0) * 100)}%` }} />
              </div>
              <span className="ml-auto text-xs text-muted">
                {detail.mastery.reviewed > 0 ? `${detail.mastery.reviewed}/${detail.mastery.cards} studied` : `${detail.mastery.cards} cards`}
              </span>
            </div>
          )}

          {/* Lesson */}
          <div className="mb-6">
            {lesson?.status === 'done' ? (
              <a href={`/embed/lesson/${topicId}`} target="_blank" rel="noreferrer"
                className="flex items-center gap-3 rounded-lg border border-purple-500/30 bg-purple-500/10 px-4 py-3 transition-colors hover:bg-purple-500/20">
                <span className="text-lg">📖</span>
                <span className="flex-1">
                  <span className="block text-sm font-semibold text-purple-100">Read the lesson</span>
                  <span className="block text-xs text-muted">{lesson.words} words · {lesson.diagrams} diagrams · {lesson.model}</span>
                </span>
                <span className="text-muted">↗</span>
              </a>
            ) : lesson && (lesson.status === 'pending' || lesson.status === 'running') ? (
              <div className="flex items-center gap-3 rounded-lg border border-purple-500/30 bg-purple-500/[0.08] px-4 py-3 text-sm">
                <span className="h-2 w-2 animate-pulse rounded-full bg-purple-400" />
                <span className="text-muted">Writing the lesson — a few minutes.</span>
              </div>
            ) : (
              <button onClick={() => post(`/api/app/topic/${topicId}/lesson`, 'Writing a full lesson…')}
                className="w-full rounded-lg border border-purple-500/40 bg-purple-500/10 py-2.5 text-sm font-medium text-purple-100 transition-colors hover:bg-purple-500/20">
                ✨ Generate comprehensive lesson
              </button>
            )}
          </div>

          {detail && working && (
            <div className="mb-5 flex items-center gap-3 rounded-lg border border-edge bg-panel px-4 py-3 text-sm">
              <span className="h-2 w-2 animate-pulse rounded-full bg-core" />
              <span className="text-muted">Searching the web for resources — updates on its own.</span>
            </div>
          )}

          {detail?.enrichStatus === 'failed' && (
            <div className="mb-5 rounded-lg border border-red-900/60 bg-red-950/30 px-4 py-3 text-sm">
              <p className="text-red-300">Research failed for this topic.</p>
              <button onClick={() => post(`/api/app/topic/${topicId}/enrich`, 'Re-researching…')}
                className="mt-2 rounded border border-red-800 px-2.5 py-1 text-xs text-red-200 hover:bg-red-900/30">Try again</button>
            </div>
          )}

          {detail && detail.resources.length > 0 && (
            <section className="mb-7">
              <h3 className="mb-2.5 text-xs font-semibold uppercase tracking-wide text-muted">Resources</h3>
              <ul className="space-y-1.5">
                {detail.resources.map((r) => (
                  <li key={r.id}>
                    <a href={r.url} target="_blank" rel="noreferrer noopener"
                      className="flex gap-3 rounded-lg border border-edge bg-panel px-3 py-2.5 transition-colors hover:border-muted">
                      <span className="mt-0.5 w-4 shrink-0 text-center text-core">{RESOURCE_ICON[r.kind] ?? '·'}</span>
                      <span className="min-w-0 flex-1">
                        <span className="block text-sm font-medium leading-snug">{r.title}</span>
                        <span className="mt-0.5 block text-xs text-muted">
                          {r.source}{r.durationMin ? ` · ${r.durationMin} min` : ''}{r.why ? ` · ${r.why}` : ''}
                        </span>
                      </span>
                    </a>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {detail?.guideMd && (
            <section>
              <h3 className="mb-2.5 text-xs font-semibold uppercase tracking-wide text-muted">Study notes</h3>
              <div className="prose-guide text-sm"><ReactMarkdown>{detail.guideMd}</ReactMarkdown></div>
            </section>
          )}
        </div>
      </aside>
    </>
  );
}
