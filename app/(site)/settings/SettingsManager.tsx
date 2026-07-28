'use client';

import { useEffect, useState } from 'react';

const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
const TASK_ORDER = ['skeleton', 'enrich', 'lesson', 'qa', 'cards', 'extend', 'project'];

interface TaskModel { model: string; effort: string }
interface Settings {
  apiKeySet: boolean;
  apiKeyHint: string | null;
  openaiApiKeySet: boolean;
  openaiApiKeyHint: string | null;
  baseUrl: string | null;
  utilizationCeiling: number;
  tasks: Record<string, TaskModel>;
  suggestedModels: string[];
  taskMeta: Record<string, { label: string; description: string }>;
}

export default function SettingsManager() {
  const [s, setS] = useState<Settings | null>(null);
  const [keyDraft, setKeyDraft] = useState('');
  const [clearKey, setClearKey] = useState(false);
  const [openaiDraft, setOpenaiDraft] = useState('');
  const [clearOpenai, setClearOpenai] = useState(false);
  const [baseUrl, setBaseUrl] = useState('');
  const [ceiling, setCeiling] = useState(60);
  const [tasks, setTasks] = useState<Record<string, TaskModel>>({});
  const [saving, setSaving] = useState(false);
  const [savedAt, setSavedAt] = useState<number | null>(null);

  function apply(data: Settings) {
    setS(data);
    setBaseUrl(data.baseUrl ?? '');
    setCeiling(data.utilizationCeiling);
    setTasks(data.tasks);
    setKeyDraft('');
    setClearKey(false);
    setOpenaiDraft('');
    setClearOpenai(false);
  }

  useEffect(() => {
    void fetch('/api/app/settings').then((r) => r.json()).then(apply);
  }, []);

  async function save() {
    setSaving(true);
    const body: Record<string, unknown> = { utilizationCeiling: ceiling, tasks };
    body.baseUrl = baseUrl.trim() || null;
    if (clearKey) body.apiKey = null;
    else if (keyDraft.trim()) body.apiKey = keyDraft.trim();
    if (clearOpenai) body.openaiApiKey = null;
    else if (openaiDraft.trim()) body.openaiApiKey = openaiDraft.trim();
    const updated = await fetch('/api/app/settings', {
      method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    }).then((r) => r.json());
    apply(updated);
    setSaving(false);
    setSavedAt(Date.now());
  }

  if (!s) return <p className="text-muted">Loading…</p>;

  return (
    <div className="mx-auto max-w-2xl space-y-8">
      <h1 className="text-2xl font-bold">Settings</h1>

      {/* Account */}
      <section className="space-y-3">
        <h2 className="text-sm font-semibold uppercase tracking-wide text-muted">Anthropic account</h2>
        <label className="block text-sm">
          <span className="text-muted">API key</span>
          <input
            type="password"
            value={keyDraft}
            disabled={clearKey}
            onChange={(e) => { setKeyDraft(e.target.value); if (e.target.value) setClearKey(false); }}
            placeholder={clearKey ? 'Will be removed on save' : s.apiKeyHint ? `Key set (${s.apiKeyHint}) — enter a new key to replace` : 'sk-ant-…'}
            className="mt-1 w-full rounded-md border border-edge bg-panel px-3 py-2 disabled:opacity-50"
          />
        </label>
        {s.apiKeySet && (
          <label className="flex items-center gap-2 text-xs text-muted">
            <input type="checkbox" checked={clearKey} onChange={(e) => setClearKey(e.target.checked)} />
            Remove key (use Claude Code login)
          </label>
        )}
        <label className="block text-sm">
          <span className="text-muted">API base URL (optional)</span>
          <input value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)}
            className="mt-1 w-full rounded-md border border-edge bg-panel px-3 py-2" placeholder="https://…" />
        </label>
        <p className="text-xs text-muted">
          Leave blank to use your Claude Code login. A key bills against the Anthropic API instead; it&apos;s
          stored locally and never shown again once saved.
        </p>
      </section>

      {/* OpenAI */}
      <section className="space-y-3">
        <h2 className="text-sm font-semibold uppercase tracking-wide text-muted">OpenAI (optional)</h2>
        <label className="block text-sm">
          <span className="text-muted">OpenAI API key</span>
          <input
            type="password"
            value={openaiDraft}
            disabled={clearOpenai}
            onChange={(e) => { setOpenaiDraft(e.target.value); if (e.target.value) setClearOpenai(false); }}
            placeholder={clearOpenai ? 'Will be removed on save' : s.openaiApiKeyHint ? `Key set (${s.openaiApiKeyHint})` : 'sk-…'}
            className="mt-1 w-full rounded-md border border-edge bg-panel px-3 py-2 disabled:opacity-50"
          />
        </label>
        {s.openaiApiKeySet && (
          <label className="flex items-center gap-2 text-xs text-muted">
            <input type="checkbox" checked={clearOpenai} onChange={(e) => setClearOpenai(e.target.checked)} />
            Remove OpenAI key
          </label>
        )}
        <p className="text-xs text-muted">
          Set this to use OpenAI for any task whose model below is an OpenAI model (e.g. <code>gpt-5</code>,{' '}
          <code>o3</code>). The provider is chosen automatically from the model id.
        </p>
      </section>

      {/* Budget */}
      <section className="space-y-2">
        <h2 className="text-sm font-semibold uppercase tracking-wide text-muted">Research budget</h2>
        <div className="flex items-center justify-between text-sm">
          <span>Pause background research at</span>
          <span className="font-medium tabular-nums">{ceiling}%</span>
        </div>
        <input type="range" min={10} max={100} step={5} value={ceiling}
          onChange={(e) => setCeiling(Number(e.target.value))} className="w-full accent-[#f7c948]" />
        <p className="text-xs text-muted">
          Background resource-gathering stops once plan usage reaches this threshold. Lessons and
          questions you ask directly always run.
        </p>
      </section>

      {/* Models */}
      <section className="space-y-3">
        <h2 className="text-sm font-semibold uppercase tracking-wide text-muted">Models</h2>
        <div className="space-y-4">
          {TASK_ORDER.filter((k) => s.taskMeta[k]).map((k) => {
            const meta = s.taskMeta[k];
            const t = tasks[k] ?? { model: '', effort: 'high' };
            return (
              <div key={k} className="rounded-lg border border-edge bg-panel p-3">
                <div className="text-sm font-medium">{meta.label}</div>
                <div className="text-xs text-muted">{meta.description}</div>
                <div className="mt-2 flex gap-2">
                  <input
                    list="model-suggestions"
                    value={t.model}
                    onChange={(e) => setTasks((ts) => ({ ...ts, [k]: { ...t, model: e.target.value } }))}
                    className="flex-1 rounded-md border border-edge bg-ink px-2.5 py-1.5 text-sm"
                    placeholder="model id"
                  />
                  <select
                    value={t.effort}
                    onChange={(e) => setTasks((ts) => ({ ...ts, [k]: { ...t, effort: e.target.value } }))}
                    className="rounded-md border border-edge bg-ink px-2 py-1.5 text-sm"
                  >
                    {EFFORTS.map((e) => <option key={e} value={e}>{e}</option>)}
                  </select>
                </div>
              </div>
            );
          })}
        </div>
        <datalist id="model-suggestions">
          {s.suggestedModels.map((m) => <option key={m} value={m} />)}
        </datalist>
      </section>

      <div className="flex items-center gap-3">
        <button onClick={save} disabled={saving}
          className="rounded-md bg-core px-4 py-2 text-sm font-semibold text-ink disabled:opacity-50">
          {saving ? 'Saving…' : 'Save'}
        </button>
        {savedAt && <span className="text-sm text-green-400">✓ Saved</span>}
      </div>
    </div>
  );
}
