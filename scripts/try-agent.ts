/**
 * Terminal harness for the agent layer, so Stage A and Stage B can be verified
 * without any UI in the way.
 *
 *   node scripts/try-agent.ts skeleton "learn rust for systems programming"
 *   node scripts/try-agent.ts enrich "Rust" "Ownership" "borrow checker basics"
 *   node scripts/try-agent.ts check <url>...   # HEAD every url, report status
 */
import { generateSkeleton } from '../lib/agent/skeleton.ts';
import { enrichTopic, sanitize } from '../lib/agent/enrich.ts';

const log = (e: { type: string; name?: string; detail?: string; message?: string }) =>
  console.error(
    e.type === 'tool' ? `  · ${e.name}${e.detail ? `: ${e.detail}` : ''}` : `  · ${e.message}`,
  );

const [mode, ...args] = process.argv.slice(2);
const started = Date.now();

if (mode === 'skeleton') {
  const s = await generateSkeleton(args.join(' '), log);
  console.error(`\n${s.title} — ${s.phases.length} phases, ` +
    `${s.phases.reduce((n, p) => n + p.topics.length, 0)} topics, ${s.edges.length} edges ` +
    `(${((Date.now() - started) / 1000).toFixed(0)}s)`);
  console.log(JSON.stringify(s, null, 2));
} else if (mode === 'enrich') {
  const [roadmapTitle, topicTitle, blurb = ''] = args;
  const e = sanitize(
    await enrichTopic({ roadmapTitle, phaseTitle: roadmapTitle, topicTitle, blurb }, log),
  );
  console.error(
    `\n${e.resources.length} resources, ${e.flashcards.length} cards, ${e.quiz.length} quiz ` +
      `(${((Date.now() - started) / 1000).toFixed(0)}s)`,
  );
  console.log(JSON.stringify(e, null, 2));
} else if (mode === 'check') {
  for (const url of args) {
    try {
      const r = await fetch(url, { redirect: 'follow', headers: { 'user-agent': 'Mozilla/5.0' } });
      console.log(`${r.status} ${url}`);
    } catch (err) {
      console.log(`ERR ${url} — ${err instanceof Error ? err.message : err}`);
    }
  }
} else {
  console.error('usage: try-agent.ts skeleton|enrich|check ...');
  process.exit(1);
}
