'use client';

import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';

const EXAMPLES = [
  'Become an AI engineer who can ship RAG and agent systems in production',
  'Learn Rust well enough to contribute to a systems codebase',
  'Understand modern CSS layout and design systems as a backend dev',
  'Go from pandas to production data engineering on Spark',
];

export default function NewRoadmapPage() {
  const router = useRouter();
  const [description, setDescription] = useState('');
  const [log, setLog] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const textarea = useRef<HTMLTextAreaElement>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!description.trim() || busy) return;

    setBusy(true);
    setError(null);
    setLog(['Sending to Claude…']);

    try {
      const res = await fetch('/api/generate', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ description }),
      });
      if (!res.ok || !res.body) throw new Error(`Request failed (${res.status})`);

      // Minimal SSE reader: frames are separated by a blank line.
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        let split: number;
        while ((split = buffer.indexOf('\n\n')) !== -1) {
          const frame = buffer.slice(0, split);
          buffer = buffer.slice(split + 2);

          const event = frame.match(/^event: (.*)$/m)?.[1];
          const dataLine = frame.match(/^data: (.*)$/m)?.[1];
          if (!event || !dataLine) continue;
          const data = JSON.parse(dataLine);

          if (event === 'status') setLog((l) => [...l, data.message]);
          else if (event === 'error') {
            setError(data.message);
            setBusy(false);
          } else if (event === 'done') {
            setLog((l) => [...l, `Created "${data.title}" — opening…`]);
            router.push(`/r/${data.id}`);
            return;
          }
        }
      }
      if (busy) setBusy(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto max-w-2xl">
      <h1 className="text-2xl font-semibold tracking-tight">What do you want to learn?</h1>
      <p className="mt-2 text-sm text-muted">
        Describe the goal in your own words — where you are now and what you want to be able to do.
        The more specific you are, the better the roadmap.
      </p>

      <form onSubmit={submit} className="mt-6">
        <textarea
          ref={textarea}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) submit(e);
          }}
          disabled={busy}
          rows={5}
          placeholder="e.g. I'm a backend engineer. I want to be able to design, build and evaluate production RAG pipelines and tool-using agents…"
          className="w-full resize-y rounded-xl border border-edge bg-panel px-4 py-3 text-sm outline-none transition-colors placeholder:text-muted/60 focus:border-muted disabled:opacity-60"
        />

        <div className="mt-3 flex items-center gap-3">
          <button
            type="submit"
            disabled={busy || !description.trim()}
            className="rounded-md bg-core px-4 py-2 text-sm font-semibold text-ink transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {busy ? 'Generating…' : 'Generate roadmap'}
          </button>
          <span className="text-xs text-muted">⌘↵ to submit · takes 1–2 minutes</span>
        </div>
      </form>

      {!busy && log.length === 0 && (
        <div className="mt-8">
          <div className="mb-2 text-xs uppercase tracking-wide text-muted">Or start from one of these</div>
          <div className="flex flex-wrap gap-2">
            {EXAMPLES.map((ex) => (
              <button
                key={ex}
                onClick={() => {
                  setDescription(ex);
                  textarea.current?.focus();
                }}
                className="rounded-full border border-edge px-3 py-1.5 text-xs text-muted transition-colors hover:border-muted hover:text-white"
              >
                {ex}
              </button>
            ))}
          </div>
        </div>
      )}

      {log.length > 0 && (
        <div className="mt-6 rounded-xl border border-edge bg-panel p-4">
          <ul className="space-y-1.5 font-mono text-xs text-muted">
            {log.map((line, i) => (
              <li key={i} className={i === log.length - 1 && busy ? 'text-white' : ''}>
                <span className="text-core">·</span> {line}
              </li>
            ))}
          </ul>
          {busy && (
            <p className="mt-3 border-t border-edge pt-3 text-xs text-muted">
              Building the structure now. Resources, guides and review cards for each topic are
              researched afterwards in the background — you can start reading as soon as the roadmap
              opens.
            </p>
          )}
        </div>
      )}

      {error && (
        <div className="mt-4 rounded-xl border border-red-900/60 bg-red-950/30 p-4 text-sm text-red-300">
          {error}
        </div>
      )}
    </div>
  );
}
