'use client';

import { useEffect, useState } from 'react';

interface RoutingInfo {
  enabled: boolean;
  proxy: string | null;
  kind: 'socks' | 'http' | null;
  bridged: boolean;
  bypass: string | null;
  customCa: boolean;
  problem: string | null;
}

interface CurrentActivity {
  kind: 'enrich' | 'project';
  title: string;
  phase: string;
  roadmap: string;
  startedAt: number;
  step: string | null;
  stepCount: number;
}

interface QueueStatus {
  paused: boolean;
  reason: 'limit' | 'budget' | null;
  resumesAt: string | null;
  message: string | null;
  utilization: number | null;
  ceiling: number;
  queued: number;
  routing: string;
  routingInfo: RoutingInfo;
  current: CurrentActivity | null;
}

/**
 * Persistent bar across the top of every page: how Claude traffic is routed,
 * whether research is paused on the usage ceiling, and a live toast showing the
 * topic currently being researched.
 */
export default function StatusBar() {
  const [status, setStatus] = useState<QueueStatus | null>(null);
  const [dismissedProxy, setDismissedProxy] = useState(false);

  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const res = await fetch('/api/queue', { cache: 'no-store' });
        if (alive && res.ok) setStatus(await res.json());
      } catch {
        /* server down; leave the last known state on screen */
      }
    };
    void load();
    // Fast enough that the toast tracks the model's searches, cheap because
    // it's a local read.
    const timer = setInterval(load, 4000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, []);

  if (!status) return null;

  const r = status.routingInfo;
  const proxied = r.enabled && !r.problem;

  return (
    <>
      <div className="flex flex-wrap items-center gap-2 border-b border-edge bg-panel/40 px-5 py-1.5 text-[11px]">
        {/* Proxy state — a badge when routed, a warning when not. */}
        {proxied ? (
          <span
            className="flex items-center gap-1.5 rounded-full border border-done/40 bg-done/10 px-2 py-0.5 text-done"
            title={`Claude requests ${status.routing}`}
          >
            <LockIcon />
            Proxied
            <span className="text-done/70">{r.proxy}</span>
            {r.kind === 'socks' && <span className="text-done/60">· SOCKS bridged</span>}
          </span>
        ) : (
          !dismissedProxy && (
            <span className="flex items-center gap-1.5 rounded-full border border-amber-700/50 bg-amber-950/30 px-2 py-0.5 text-amber-300">
              <WarnIcon />
              {r.problem ? (
                <>Proxy configured but not active — {r.problem}</>
              ) : (
                <>Not proxied — Claude requests go direct</>
              )}
              <button
                onClick={() => setDismissedProxy(true)}
                className="ml-1 text-amber-300/60 hover:text-amber-200"
                aria-label="Dismiss"
              >
                ✕
              </button>
            </span>
          )
        )}

        {/* Usage ceiling */}
        {status.utilization != null && (
          <span
            className={`flex items-center gap-1.5 rounded-full border px-2 py-0.5 ${
              status.paused
                ? 'border-red-800/60 bg-red-950/30 text-red-300'
                : status.utilization >= status.ceiling * 0.8
                  ? 'border-amber-700/50 bg-amber-950/30 text-amber-300'
                  : 'border-edge text-muted'
            }`}
            title={`Ceiling ${status.ceiling}% — background research stops above this`}
          >
            Claude usage {Math.round(status.utilization)}% / {status.ceiling}%
            {status.paused && status.reason === 'budget' && ' · research stopped'}
            {status.paused && status.reason === 'limit' && ' · limit hit, paused'}
          </span>
        )}

        {status.queued > 0 && (
          <span className="text-muted">{status.queued} queued</span>
        )}

        {status.paused && status.resumesAt && (
          <span className="text-muted">
            resumes {new Date(status.resumesAt).toLocaleTimeString([], {
              hour: '2-digit',
              minute: '2-digit',
            })}
          </span>
        )}
      </div>

      {status.paused && status.message && (
        <div className="border-b border-red-900/40 bg-red-950/20 px-5 py-2 text-xs text-red-200/90">
          {status.message}
        </div>
      )}

      <ActivityToast current={status.current} queued={status.queued} />
    </>
  );
}

/** Floating card showing what's being researched right now. */
function ActivityToast({
  current,
  queued,
}: {
  current: CurrentActivity | null;
  queued: number;
}) {
  const [elapsed, setElapsed] = useState(0);

  useEffect(() => {
    if (!current) return;
    const tick = () => setElapsed(Math.round((Date.now() - current.startedAt) / 1000));
    tick();
    const t = setInterval(tick, 1000);
    return () => clearInterval(t);
  }, [current]);

  if (!current) return null;

  return (
    <div className="pointer-events-none fixed bottom-5 right-5 z-50 w-[22rem] max-w-[calc(100vw-2.5rem)]">
      <div className="pointer-events-auto overflow-hidden rounded-xl border border-core/30 bg-panel/95 shadow-2xl backdrop-blur">
        <div className="flex items-start gap-2.5 px-3.5 py-3">
          <span className="mt-1 flex h-2 w-2 shrink-0">
            <span className="absolute inline-flex h-2 w-2 animate-ping rounded-full bg-core opacity-60" />
            <span className="relative inline-flex h-2 w-2 rounded-full bg-core" />
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex items-baseline gap-2">
              <span className="text-[10px] font-semibold uppercase tracking-wide text-core">
                {current.kind === 'project' ? 'Designing project' : 'Researching'}
              </span>
              <span className="text-[10px] tabular-nums text-muted">{elapsed}s</span>
              {queued > 0 && (
                <span className="ml-auto text-[10px] text-muted">{queued} queued</span>
              )}
            </div>
            <p className="mt-0.5 truncate text-sm font-medium" title={current.title}>
              {current.title}
            </p>
            <p className="truncate text-[11px] text-muted" title={current.phase}>
              {current.roadmap} · {current.phase}
            </p>
            {current.step && (
              <p
                className="mt-1.5 truncate border-t border-edge pt-1.5 font-mono text-[10px] text-muted"
                title={current.step}
              >
                {current.step}
              </p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function LockIcon() {
  return (
    <svg width="9" height="11" viewBox="0 0 9 11" fill="none" aria-hidden>
      <path
        d="M2 4V2.8a2.5 2.5 0 0 1 5 0V4M1.4 4h6.2A.9.9 0 0 1 8.5 5v4.2a.9.9 0 0 1-.9.9H1.4a.9.9 0 0 1-.9-.9V5a.9.9 0 0 1 .9-1Z"
        stroke="currentColor"
        strokeWidth="1.1"
        strokeLinecap="round"
      />
    </svg>
  );
}

function WarnIcon() {
  return (
    <svg width="11" height="11" viewBox="0 0 12 12" fill="none" aria-hidden>
      <path
        d="M6 1.4 11 10.4H1L6 1.4Z"
        stroke="currentColor"
        strokeWidth="1.1"
        strokeLinejoin="round"
      />
      <path d="M6 5v2.2M6 8.9v.1" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
    </svg>
  );
}
