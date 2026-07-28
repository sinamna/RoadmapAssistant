'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import ReactMarkdown from 'react-markdown';

/** A card as /api/app/review returns it (camelCase, multi-select aware). */
interface Card {
  id: string;
  kind: string;
  context: string;
  why: string;
  front: string;
  back: string;
  choices: string[] | null;
  answerIdx: number | null;
  answerIdxs: number[] | null;
  explanation: string;
  topicTitle: string;
  roadmapTitle: string;
}

const GRADES = [
  { grade: 2, label: 'Again', hint: 'blanked', cls: 'border-red-800/70 text-red-300 hover:bg-red-950/40' },
  { grade: 3, label: 'Hard', hint: 'struggled', cls: 'border-amber-800/70 text-amber-300 hover:bg-amber-950/40' },
  { grade: 4, label: 'Good', hint: 'got it', cls: 'border-edge text-white hover:bg-panel' },
  { grade: 5, label: 'Easy', hint: 'instant', cls: 'border-green-800/70 text-green-300 hover:bg-green-950/40' },
];

function correctSet(c: Card): Set<number> {
  if (c.answerIdxs && c.answerIdxs.length) return new Set(c.answerIdxs);
  if (c.answerIdx != null) return new Set([c.answerIdx]);
  return new Set();
}

export default function ReviewSession({
  roadmapId,
  focus,
  title,
}: {
  roadmapId: string | null;
  focus: boolean;
  title: string;
}) {
  const [queue, setQueue] = useState<Card[]>([]);
  const [idx, setIdx] = useState(0);
  const [revealed, setRevealed] = useState(false);
  const [picked, setPicked] = useState<number | null>(null);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [reviewed, setReviewed] = useState(0);
  const [practicing, setPracticing] = useState(false);
  const [loading, setLoading] = useState(true);
  const [menuOpen, setMenuOpen] = useState(false);

  const scope = focus ? 'focus' : roadmapId ? 'roadmap' : 'all';

  const load = useCallback(
    async (practice: boolean) => {
      setLoading(true);
      const qs = new URLSearchParams();
      if (focus) qs.set('focus', '1');
      else if (roadmapId) qs.set('roadmap', roadmapId);
      if (practice) qs.set('practice', '1');
      const res = await fetch(`/api/app/review?${qs}`, { cache: 'no-store' });
      const data = (await res.json()) as { cards: Card[] };
      setQueue(data.cards ?? []);
      setIdx(0);
      setRevealed(false);
      setPicked(null);
      setSelected(new Set());
      setReviewed(0);
      setLoading(false);
    },
    [focus, roadmapId],
  );

  useEffect(() => { void load(false); }, [load]);

  const card = queue[idx];
  const cset = card ? correctSet(card) : new Set<number>();
  const isChoice = !!card?.choices && cset.size > 0;
  const isMulti = isChoice && cset.size > 1;

  const advance = useCallback(() => {
    setRevealed(false);
    setPicked(null);
    setSelected(new Set());
    setIdx((i) => i + 1);
    setReviewed((n) => n + 1);
  }, []);

  const grade = useCallback(
    async (g: number) => {
      if (!card) return;
      const id = card.id;
      advance();
      await fetch('/api/review', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ cardId: id, grade: g }),
      });
    },
    [card, advance],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!card) return;
      if (e.key === ' ' && !revealed && !isChoice) { e.preventDefault(); setRevealed(true); }
      else if (e.key === 'Enter' && !revealed && isMulti && selected.size) { e.preventDefault(); setRevealed(true); }
      else if (revealed && e.key >= '1' && e.key <= '4') { e.preventDefault(); void grade(GRADES[Number(e.key) - 1].grade); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [card, revealed, isChoice, isMulti, selected, grade]);

  async function manage(action: 'regenerate' | 'delete') {
    setMenuOpen(false);
    if (action === 'delete' && !confirm(`Delete all review cards for ${title}? You can regenerate them anytime.`)) return;
    await fetch('/api/app/cards', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action, scope, roadmapId }),
    });
    void load(practicing);
  }

  const manageMenu = (
    <div className="relative">
      <button onClick={() => setMenuOpen((o) => !o)} className="rounded-md border border-edge px-3 py-1.5 text-sm text-muted hover:text-white">
        Manage ⌄
      </button>
      {menuOpen && (
        <div className="absolute right-0 z-10 mt-1 w-52 rounded-lg border border-edge bg-panel py-1 text-sm shadow-xl">
          <button onClick={() => manage('regenerate')} className="block w-full px-3 py-2 text-left hover:bg-edge">
            ✨ Regenerate questions
          </button>
          <div className="my-1 border-t border-edge" />
          <button onClick={() => manage('delete')} className="block w-full px-3 py-2 text-left text-red-400 hover:bg-edge">
            🗑 Delete {title} cards
          </button>
        </div>
      )}
    </div>
  );

  const header = (
    <div className="mb-4 flex items-center justify-between">
      <h1 className="text-sm text-muted">Review — <span className="text-white">{title}</span></h1>
      {manageMenu}
    </div>
  );

  if (loading) return <div className="mx-auto max-w-2xl">{header}<p className="text-muted">Loading…</p></div>;

  if (!card) {
    return (
      <div className="mx-auto max-w-2xl">
        {header}
        <div className="rounded-xl border border-edge bg-panel px-6 py-14 text-center">
          <div className="text-3xl">✓</div>
          <h2 className="mt-3 font-semibold">
            {reviewed > 0 ? `${reviewed} card${reviewed === 1 ? '' : 's'} reviewed` : practicing ? 'No cards here yet' : 'Nothing due'}
          </h2>
          <p className="mt-1.5 text-sm text-muted">
            {reviewed > 0
              ? (practicing ? 'That’s the whole set.' : 'Queue is clear. Cards come back on their own schedule.')
              : (practicing ? 'This scope has no cards yet.' : 'Nothing is due right now — but you can still drill everything in this scope.')}
          </p>
          <div className="mt-5 flex flex-wrap justify-center gap-2">
            {!practicing && reviewed === 0 && (
              <button onClick={() => { setPracticing(true); void load(true); }} className="rounded-md bg-core px-3 py-1.5 text-sm font-semibold text-ink">
                Practice all cards
              </button>
            )}
            <button onClick={() => { setPracticing(false); void load(false); }} className="rounded-md border border-edge px-3 py-1.5 text-sm text-muted hover:text-white">
              Check again
            </button>
            <Link href="/today" className="rounded-md border border-edge px-3 py-1.5 text-sm text-muted hover:text-white">Today</Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-2xl">
      {header}
      <div className="mb-3 flex items-center justify-between text-xs text-muted">
        <span>{card.roadmapTitle} · <span className="text-white">{card.topicTitle}</span></span>
        <span className="tabular-nums">{idx + 1} / {queue.length}{practicing ? ' · practice' : ''}</span>
      </div>
      <div className="mb-4 h-1 overflow-hidden rounded-full bg-edge">
        <div className="h-full rounded-full bg-core transition-[width]" style={{ width: `${(idx / queue.length) * 100}%` }} />
      </div>

      <div className="rounded-xl border border-edge bg-panel p-6">
        {card.context && (
          <div className="mb-3 rounded-lg bg-ink/50 p-3 text-sm text-muted [&_pre]:overflow-x-auto">
            <ReactMarkdown>{card.context}</ReactMarkdown>
          </div>
        )}
        <p className="text-lg font-medium leading-snug">{card.front}</p>

        {isMulti ? (
          <MultiSelect card={card} cset={cset} selected={selected} setSelected={setSelected} revealed={revealed} setRevealed={setRevealed} />
        ) : isChoice ? (
          <SingleChoice card={card} cset={cset} picked={picked} setPicked={setPicked} setRevealed={setRevealed} />
        ) : revealed ? (
          <div className="prose-invert mt-5 border-t border-edge pt-4 text-sm leading-relaxed text-muted [&_pre]:overflow-x-auto">
            <ReactMarkdown>{card.back}</ReactMarkdown>
          </div>
        ) : (
          <button onClick={() => setRevealed(true)} className="mt-5 w-full rounded-lg border border-dashed border-edge py-3 text-sm text-muted transition-colors hover:border-muted hover:text-white">
            Show answer · <kbd className="font-mono">space</kbd>
          </button>
        )}

        {revealed && card.why && (
          <p className="mt-4 border-t border-edge pt-3 text-xs text-muted">💡 {card.why}</p>
        )}
      </div>

      {revealed && (
        <div className="mt-4">
          <div className="mb-2 text-center text-xs text-muted">{isChoice ? 'How well did you know it?' : 'How close was your answer?'}</div>
          <div className="grid grid-cols-4 gap-2">
            {GRADES.map((g, i) => (
              <button key={g.grade} onClick={() => grade(g.grade)} className={`rounded-lg border py-2.5 text-sm font-medium transition-colors ${g.cls}`}>
                {g.label}
                <span className="mt-0.5 block text-[10px] font-normal opacity-60">{i + 1} · {g.hint}</span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function SingleChoice({ card, cset, picked, setPicked, setRevealed }: {
  card: Card; cset: Set<number>; picked: number | null;
  setPicked: (n: number) => void; setRevealed: (b: boolean) => void;
}) {
  const correct = picked !== null && cset.has(picked);
  return (
    <div className="mt-5 space-y-2">
      {card.choices!.map((choice, i) => {
        let cls = 'border-edge hover:border-muted';
        if (picked !== null) {
          if (cset.has(i)) cls = 'border-green-700/70 bg-green-950/25 text-green-200';
          else if (picked === i) cls = 'border-red-800/70 bg-red-950/25 text-red-200';
          else cls = 'border-edge opacity-50';
        }
        return (
          <button key={i} disabled={picked !== null} onClick={() => { setPicked(i); setRevealed(true); }}
            className={`flex w-full items-start gap-3 rounded-lg border px-3.5 py-2.5 text-left text-sm transition-colors ${cls}`}>
            <span className="mt-0.5 font-mono text-xs text-muted">{String.fromCharCode(65 + i)}</span>
            <span>{choice}</span>
          </button>
        );
      })}
      {picked !== null && (
        <p className="pt-2 text-sm text-muted">
          <span className={correct ? 'text-green-300' : 'text-red-300'}>{correct ? 'Correct. ' : 'Not quite. '}</span>
          {card.back}
        </p>
      )}
    </div>
  );
}

function MultiSelect({ card, cset, selected, setSelected, revealed, setRevealed }: {
  card: Card; cset: Set<number>; selected: Set<number>;
  setSelected: (s: Set<number>) => void; revealed: boolean; setRevealed: (b: boolean) => void;
}) {
  const isCorrect = revealed && selected.size === cset.size && [...selected].every((i) => cset.has(i));
  return (
    <div className="mt-5 space-y-2">
      <div className="text-xs text-muted">Select all that apply</div>
      {card.choices!.map((choice, i) => {
        const on = selected.has(i);
        let box = on ? '☑' : '☐';
        let cls = on ? 'border-core/50 bg-core/10' : 'border-edge hover:border-muted';
        if (revealed) {
          if (cset.has(i)) { box = '☑'; cls = 'border-green-700/70 bg-green-950/25 text-green-200'; }
          else if (on) { box = '☒'; cls = 'border-red-800/70 bg-red-950/25 text-red-200'; }
          else { box = '☐'; cls = 'border-edge opacity-50'; }
        }
        return (
          <button key={i} disabled={revealed}
            onClick={() => { const n = new Set(selected); if (on) n.delete(i); else n.add(i); setSelected(n); }}
            className={`flex w-full items-start gap-3 rounded-lg border px-3.5 py-2.5 text-left text-sm transition-colors ${cls}`}>
            <span className="mt-0.5">{box}</span>
            <span>{choice}</span>
          </button>
        );
      })}
      {revealed ? (
        <p className="pt-2 text-sm text-muted">
          <span className={isCorrect ? 'text-green-300' : 'text-red-300'}>{isCorrect ? 'Correct. ' : 'Not quite. '}</span>
          {card.back}
        </p>
      ) : (
        <button onClick={() => setRevealed(true)} disabled={selected.size === 0}
          className="mt-1 w-full rounded-lg border border-edge py-2.5 text-sm text-muted transition-colors hover:text-white disabled:opacity-40">
          Check
        </button>
      )}
    </div>
  );
}
