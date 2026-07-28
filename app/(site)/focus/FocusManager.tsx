'use client';

import { useEffect, useState } from 'react';

interface RoadmapSummary { id: string; title: string; done: number; total: number }
interface PlanRoadmap { id: string; title: string; weight: number }
interface PlanSummary {
  id: string;
  name: string;
  active: boolean;
  topicsPerDay: number;
  startDate: string | null;
  endDate: string | null;
  roadmaps: PlanRoadmap[];
  overallDone: number;
  overallTotal: number;
}

export default function FocusManager() {
  const [plans, setPlans] = useState<PlanSummary[]>([]);
  const [roadmaps, setRoadmaps] = useState<RoadmapSummary[]>([]);
  const [editing, setEditing] = useState<PlanSummary | 'new' | null>(null);
  const [loading, setLoading] = useState(true);

  async function refresh() {
    const [f, r] = await Promise.all([
      fetch('/api/app/focus').then((x) => x.json()),
      fetch('/api/app/roadmaps').then((x) => x.json()),
    ]);
    setPlans(f.plans ?? []);
    setRoadmaps(r.roadmaps ?? []);
    setLoading(false);
  }
  useEffect(() => { void refresh(); }, []);

  async function activate(id: string) {
    await fetch('/api/app/focus/select', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id }),
    });
    void refresh();
  }
  async function remove(id: string) {
    if (!confirm('Delete this focus plan?')) return;
    await fetch(`/api/app/focus?id=${id}`, { method: 'DELETE' });
    void refresh();
  }

  if (loading) return <p className="text-muted">Loading…</p>;

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold">Focus plans</h1>
        <button
          onClick={() => setEditing('new')}
          className="rounded-md bg-core px-3 py-1.5 text-sm font-semibold text-ink"
        >
          + New plan
        </button>
      </div>

      {plans.length === 0 && !editing && (
        <p className="rounded-xl border border-dashed border-edge px-6 py-12 text-center text-muted">
          No focus plans yet. Create one to get a daily set of topics and their reviews.
        </p>
      )}

      <ul className="space-y-2">
        {plans.map((p) => (
          <li
            key={p.id}
            className={`flex items-center gap-3 rounded-xl border bg-panel p-4 ${
              p.active ? 'border-core/50' : 'border-edge'
            }`}
          >
            <button
              onClick={() => activate(p.id)}
              title={p.active ? 'Active plan' : 'Make active'}
              className={`text-lg ${p.active ? 'text-core' : 'text-muted hover:text-white'}`}
            >
              {p.active ? '◉' : '○'}
            </button>
            <div className="min-w-0 flex-1">
              <div className="truncate font-medium">
                {p.name || p.roadmaps.map((r) => r.title).join(' · ')}
              </div>
              <div className="truncate text-xs text-muted">
                {p.roadmaps.length} roadmap{p.roadmaps.length === 1 ? '' : 's'} · {p.topicsPerDay}/day ·{' '}
                {p.overallDone}/{p.overallTotal}
                {p.endDate ? ` · ends ${p.endDate}` : ''}
              </div>
            </div>
            <button onClick={() => setEditing(p)} className="text-sm text-muted hover:text-white">Edit</button>
            <button onClick={() => remove(p.id)} className="text-sm text-red-400 hover:text-red-300">Delete</button>
          </li>
        ))}
      </ul>

      {editing && (
        <PlanForm
          roadmaps={roadmaps}
          plan={editing === 'new' ? null : editing}
          onDone={() => { setEditing(null); void refresh(); }}
          onCancel={() => setEditing(null)}
        />
      )}
    </div>
  );
}

function PlanForm({
  roadmaps, plan, onDone, onCancel,
}: {
  roadmaps: RoadmapSummary[];
  plan: PlanSummary | null;
  onDone: () => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState(plan?.name ?? '');
  const [weights, setWeights] = useState<Record<string, number>>(
    Object.fromEntries((plan?.roadmaps ?? []).map((r) => [r.id, r.weight])),
  );
  const [perDay, setPerDay] = useState(plan?.topicsPerDay ?? 2);
  const [start, setStart] = useState(plan?.startDate ?? '');
  const [end, setEnd] = useState(plan?.endDate ?? '');

  const selected = Object.keys(weights);

  async function save() {
    const body = {
      id: plan?.id,
      name,
      roadmaps: roadmaps.filter((r) => weights[r.id] != null).map((r) => ({ id: r.id, weight: weights[r.id] })),
      topicsPerDay: perDay,
      startDate: start || null,
      endDate: end || null,
    };
    await fetch('/api/app/focus', {
      method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    });
    onDone();
  }

  return (
    <div className="space-y-4 rounded-xl border border-edge bg-panel p-5">
      <h2 className="font-semibold">{plan ? 'Edit plan' : 'New focus plan'}</h2>

      <label className="block text-sm">
        <span className="text-muted">Name (optional)</span>
        <input
          value={name} onChange={(e) => setName(e.target.value)}
          className="mt-1 w-full rounded-md border border-edge bg-ink px-3 py-2"
          placeholder="e.g. AI eng sprint"
        />
      </label>

      <div>
        <div className="text-sm text-muted">Roadmaps &amp; weight</div>
        <ul className="mt-2 space-y-1.5">
          {roadmaps.map((r) => {
            const on = weights[r.id] != null;
            return (
              <li key={r.id} className="flex items-center gap-3">
                <button
                  onClick={() => setWeights((w) => {
                    const n = { ...w };
                    if (on) delete n[r.id]; else n[r.id] = 1;
                    return n;
                  })}
                  className={on ? 'text-core' : 'text-muted'}
                >
                  {on ? '☑' : '☐'}
                </button>
                <span className="flex-1 truncate text-sm">{r.title}</span>
                {on && (
                  <span className="flex items-center gap-1 text-sm text-muted">
                    weight
                    <input
                      type="number" min={1} max={5} value={weights[r.id]}
                      onChange={(e) => setWeights((w) => ({ ...w, [r.id]: Math.max(1, Math.min(5, Number(e.target.value) || 1)) }))}
                      className="w-14 rounded border border-edge bg-ink px-2 py-1"
                    />
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      </div>

      <label className="flex items-center justify-between text-sm">
        <span className="text-muted">Topics per day</span>
        <input
          type="number" min={1} max={10} value={perDay}
          onChange={(e) => setPerDay(Math.max(1, Math.min(10, Number(e.target.value) || 1)))}
          className="w-20 rounded-md border border-edge bg-ink px-3 py-2"
        />
      </label>

      <div className="flex gap-3 text-sm">
        <label className="flex-1">
          <span className="text-muted">Start (optional)</span>
          <input type="date" value={start} onChange={(e) => setStart(e.target.value)}
            className="mt-1 w-full rounded-md border border-edge bg-ink px-3 py-2" />
        </label>
        <label className="flex-1">
          <span className="text-muted">End (optional)</span>
          <input type="date" value={end} onChange={(e) => setEnd(e.target.value)}
            className="mt-1 w-full rounded-md border border-edge bg-ink px-3 py-2" />
        </label>
      </div>

      <div className="flex justify-end gap-2">
        <button onClick={onCancel} className="rounded-md border border-edge px-3 py-1.5 text-sm text-muted hover:text-white">
          Cancel
        </button>
        <button
          onClick={save} disabled={selected.length === 0}
          className="rounded-md bg-core px-3 py-1.5 text-sm font-semibold text-ink disabled:opacity-40"
        >
          {plan ? 'Save' : 'Create'}
        </button>
      </div>
    </div>
  );
}
