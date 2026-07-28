'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';

interface SidebarRoadmap { id: string; title: string; done: number; total: number; due: number }
interface SidebarFocus { id: string; name: string; roadmaps: string[]; active: boolean }

type Tab = 'roadmaps' | 'reviews' | 'focus';

export default function Sidebar({
  roadmaps,
  focus,
  totalDue,
}: {
  roadmaps: SidebarRoadmap[];
  focus: SidebarFocus[];
  totalDue: number;
}) {
  const path = usePathname();
  const start: Tab = path.startsWith('/review') ? 'reviews' : path.startsWith('/focus') ? 'focus' : 'roadmaps';
  const [tab, setTab] = useState<Tab>(start);
  useEffect(() => { setTab(start); }, [start]);

  return (
    <aside className="flex h-screen w-64 shrink-0 flex-col border-r border-edge bg-panel/40">
      {/* Brand */}
      <div className="px-3 pb-2 pt-3">
        <Link href="/today" className="block px-2 text-sm font-semibold tracking-tight">
          Roadmap<span className="text-core"> Assistant</span>
        </Link>
      </div>

      {/* Today */}
      <div className="px-3">
        <Row href="/today" active={path === '/today'} icon="☀️" label="Today" badge={totalDue} />
      </div>

      {/* Tabs */}
      <div className="mx-3 mt-2 grid grid-cols-3 rounded-lg border border-edge p-0.5 text-xs">
        {(['roadmaps', 'reviews', 'focus'] as Tab[]).map((t) => (
          <button
            key={t}
            onClick={() => setTab(t)}
            className={`rounded-md py-1 capitalize transition-colors ${
              tab === t ? 'bg-edge text-white' : 'text-muted hover:text-white'
            }`}
          >
            {t}
          </button>
        ))}
      </div>

      {/* List */}
      <div className="mt-2 flex-1 overflow-y-auto px-3 pb-2">
        {tab === 'roadmaps' && (
          <ul className="space-y-0.5">
            {roadmaps.map((r) => (
              <li key={r.id}>
                <Link
                  href={`/r/${r.id}`}
                  className={`block rounded-md px-2 py-1.5 transition-colors ${
                    path === `/r/${r.id}` ? 'bg-edge' : 'hover:bg-edge/50'
                  }`}
                >
                  <div className="truncate text-sm">{r.title}</div>
                  <div className="mt-1 flex items-center gap-1.5">
                    <div className="h-1 flex-1 overflow-hidden rounded-full bg-edge">
                      <div className="h-full bg-done" style={{ width: `${r.total ? (r.done / r.total) * 100 : 0}%` }} />
                    </div>
                    <span className="text-[10px] tabular-nums text-muted">{r.done}/{r.total}</span>
                  </div>
                </Link>
              </li>
            ))}
            {roadmaps.length === 0 && <p className="px-2 py-2 text-xs text-muted">No roadmaps yet.</p>}
          </ul>
        )}

        {tab === 'reviews' && (
          <ul className="space-y-0.5">
            <li>
              <Row href="/review" active={path === '/review'} icon="🗂" label="All roadmaps" badge={totalDue} small />
            </li>
            <li className="px-2 pb-1 pt-3 text-[10px] uppercase tracking-wide text-muted">By roadmap</li>
            {roadmaps.map((r) => (
              <li key={r.id}>
                <Row href={`/review?roadmap=${r.id}`} active={false} icon="▫️" label={r.title} badge={r.due} small dash />
              </li>
            ))}
          </ul>
        )}

        {tab === 'focus' && (
          <ul className="space-y-0.5">
            {focus.map((f) => (
              <li key={f.id}>
                <Link href="/focus" className="flex items-center gap-2 rounded-md px-2 py-1.5 hover:bg-edge/50">
                  <span className={f.active ? 'text-core' : 'text-muted'}>{f.active ? '◉' : '○'}</span>
                  <span className="truncate text-sm">{f.name || f.roadmaps.join(' · ')}</span>
                </Link>
              </li>
            ))}
            <li>
              <Link href="/focus" className="mt-1 block rounded-md px-2 py-1.5 text-sm text-core hover:bg-edge/50">
                + New / manage plans
              </Link>
            </li>
          </ul>
        )}
      </div>

      {/* New roadmap */}
      {tab === 'roadmaps' && (
        <div className="px-3 pb-2">
          <Link href="/new" className="block rounded-md bg-core py-1.5 text-center text-sm font-semibold text-ink">
            + New roadmap
          </Link>
        </div>
      )}

      {/* Footer */}
      <Footer />
    </aside>
  );
}

function Row({
  href, active, icon, label, badge, small, dash,
}: {
  href: string; active: boolean; icon: string; label: string; badge?: number; small?: boolean; dash?: boolean;
}) {
  return (
    <Link
      href={href}
      className={`flex items-center gap-2 rounded-md px-2 py-1.5 transition-colors ${
        active ? 'bg-edge' : 'hover:bg-edge/50'
      }`}
    >
      <span className={small ? 'text-xs' : ''}>{icon}</span>
      <span className={`min-w-0 flex-1 truncate ${small ? 'text-sm' : 'text-sm font-medium'}`}>{label}</span>
      {badge ? (
        <span className="rounded-full bg-core px-1.5 text-[10px] font-semibold text-ink">{badge}</span>
      ) : dash ? (
        <span className="text-[10px] text-muted/60">—</span>
      ) : null}
    </Link>
  );
}

/** Compact routing/usage line + settings, like the native sidebar footer. */
function Footer() {
  const [q, setQ] = useState<{ proxied: boolean; util: number | null; ceiling: number; paused: boolean } | null>(null);
  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const r = await fetch('/api/queue', { cache: 'no-store' });
        if (!alive || !r.ok) return;
        const d = await r.json();
        setQ({ proxied: !!d.routingInfo?.enabled && !d.routingInfo?.problem, util: d.utilization, ceiling: d.ceiling, paused: d.paused });
      } catch { /* leave last state */ }
    };
    void load();
    const t = setInterval(load, 8000);
    return () => { alive = false; clearInterval(t); };
  }, []);

  return (
    <div className="flex items-center gap-2 border-t border-edge px-3 py-2 text-[10px]">
      <span className={q?.proxied ? 'text-green-400' : 'text-core'}>
        {q?.proxied ? '🔒 Proxied' : '⚠ Direct'}
      </span>
      {q?.util != null && (
        <span className={`tabular-nums ${q.paused ? 'text-red-400' : 'text-muted'}`}>{Math.round(q.util)}%</span>
      )}
      <Link href="/settings" aria-label="Settings" className="ml-auto text-muted hover:text-white">⚙</Link>
    </div>
  );
}
