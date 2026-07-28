import { db, row } from './db.ts';
import {
  claimNextJob,
  countQueued,
  finishJob,
  getEarlierPhaseTitles,
  getPhaseTopics,
  getCardsContext,
  getLessonContext,
  getLessonMaterial,
  getQAHistory,
  getQAJobContext,
  getNeighbourTopics,
  getProjectContext,
  getTopicResources,
  kvGet,
  kvSet,
  releaseJob,
  requeueStaleJobs,
  saveEnrichment,
  saveCards,
  saveQAAnswer,
  saveLesson,
  saveProject,
  setEnrichStatus,
  setQAStatus,
  setLessonStatus,
  setProjectStatus,
} from './queries.ts';
import { enrichTopic, sanitize } from './agent/enrich.ts';
import { generateProject } from './agent/project.ts';
import { countDiagrams, countWords, generateLesson } from './agent/lesson.ts';
import { generateCards, sanitizeCards } from './agent/cards.ts';
import { answerQuestion } from './agent/qa.ts';
import {
  AgentError,
  latestRateLimit,
  lastCallCost,
  proxyDescription,
  routingInfo,
  type RoutingInfo,
} from './agent/client.ts';
import { modelFor, utilizationCeiling } from './settings.ts';

/**
 * In-process background worker for Stage B enrichment.
 *
 * Enrichment is slow (web research per topic), so nothing in the request path
 * ever waits on it. The worker is kicked whenever a job is enqueued and drains
 * the queue at a fixed concurrency; page loads just read whatever is done.
 *
 * State lives on globalThis so Next's dev-mode module reloading doesn't spawn a
 * second worker pool alongside the first.
 */

/**
 * One topic at a time by default. Serial research is slower in wall-clock terms
 * but spends plan usage far more gently, and it means topics complete in the
 * order you'll actually read them instead of two arbitrary ones finishing first.
 */
const CONCURRENCY = Number(process.env.ROADMAP_CONCURRENCY ?? 1);

/** How long to stand down after hitting an account-wide usage limit. */
const LIMIT_BACKOFF_MS = Number(process.env.ROADMAP_LIMIT_BACKOFF_MS ?? 15 * 60 * 1000);

/**
 * Stop starting new enrichment once plan utilization reaches this percentage,
 * leaving the rest of the session's budget for interactive Claude Code use.
 * Background research is never worth spending your last 40% on. Configurable
 * from the Settings panel; `utilizationCeiling()` reads the current value.
 */

/** What the worker is doing right now, for the live activity toast. */
export interface CurrentActivity {
  kind: 'enrich' | 'project' | 'lesson' | 'cards' | 'qa';
  title: string;
  phase: string;
  roadmap: string;
  startedAt: number;
  /** Most recent tool call, e.g. the search query being run. */
  step: string | null;
  stepCount: number;
}

interface QueueState {
  active: number;
  started: boolean;
  /** Epoch ms before which no work is attempted; set when a limit is hit. */
  pausedUntil: number;
  lastLimitMessage: string | null;
  current: CurrentActivity | null;
  /** Guards against re-logging the same pause every tick. */
  holdLogged: boolean;
}

const g = globalThis as unknown as { __roadmapAssistantQueue?: QueueState };
const state: QueueState = (g.__roadmapAssistantQueue ??= {
  active: 0,
  started: false,
  pausedUntil: 0,
  lastLimitMessage: null,
  current: null,
  holdLogged: false,
});

/**
 * True when plan utilization has reached the ceiling. Checked before claiming
 * each job, so an in-flight topic always finishes rather than being abandoned
 * halfway.
 */
function overBudget(): {
  over: boolean;
  utilization: number | null;
  resetsAt: string | null;
  why: string | null;
} {
  const snap = latestRateLimit();
  const utilization = snap?.utilization ?? null;
  const resetsAt = snap?.resetsAt ?? null;

  // Precise check, when the (experimental) percentage is available.
  const ceiling = utilizationCeiling();
  if (utilization !== null && utilization >= ceiling) {
    return {
      over: true,
      utilization,
      resetsAt,
      why: `plan usage ${utilization.toFixed(0)}% is at or above the ${ceiling}% ceiling`,
    };
  }

  // Fallback that always works: the CLI raises 'allowed_warning' as you near the
  // limit. Without it, a null utilization would make the ceiling a silent no-op.
  if (snap?.status === 'allowed_warning' || snap?.status === 'rejected') {
    return {
      over: true,
      utilization,
      resetsAt,
      why: `Claude Code reports plan status "${snap.status}"`,
    };
  }

  return { over: false, utilization, resetsAt, why: null };
}

export interface QueueStatus {
  paused: boolean;
  reason: 'limit' | 'budget' | null;
  resumesAt: string | null;
  message: string | null;
  utilization: number | null;
  ceiling: number;
  queued: number;
  /** How Claude requests are routed, credentials redacted. */
  routing: string;
  /** Structured routing state for the UI banner. */
  routingInfo: RoutingInfo;
  /** What the worker is researching right now, or null when idle. */
  current: CurrentActivity | null;
}

/** Surfaced by the API so the UI can explain a stalled queue. */
export function queueStatus(): QueueStatus {
  const budget = overBudget();
  const backoffPaused = Date.now() < state.pausedUntil;

  if (backoffPaused) {
    return {
      paused: true,
      reason: 'limit',
      resumesAt: new Date(state.pausedUntil).toISOString(),
      message: state.lastLimitMessage,
      utilization: budget.utilization,
      ceiling: utilizationCeiling(),
      queued: countQueued(),
      routing: proxyDescription(),
      routingInfo: routingInfo(),
      current: state.current,
    };
  }
  if (budget.over) {
    return {
      paused: true,
      reason: 'budget',
      resumesAt: budget.resetsAt,
      message:
        `Background research paused — ${budget.why}. It resumes automatically when the ` +
        `usage window resets, leaving the rest of your session for interactive use.`,
      utilization: budget.utilization,
      ceiling: utilizationCeiling(),
      queued: countQueued(),
      routing: proxyDescription(),
      routingInfo: routingInfo(),
      current: state.current,
    };
  }
  return {
    paused: false,
    reason: null,
    resumesAt: null,
    message: null,
    utilization: budget.utilization,
    ceiling: utilizationCeiling(),
    queued: countQueued(),
    routing: proxyDescription(),
    routingInfo: routingInfo(),
    current: state.current,
  };
}

/** "$0.0421 · 118k in / 3.2k out · 14 turns", or '' when unavailable. */
function costLine(): string {
  const c = lastCallCost();
  if (!c || !c.usd) return '';
  const k = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n));
  return ` · $${c.usd.toFixed(4)} (${k(c.inputTokens)} in / ${k(c.outputTokens)} out, ${c.turns} turns)`;
}

/** Timestamped, greppable prefix — every queue line goes through here. */
function log(message: string): void {
  console.log(`[queue ${new Date().toISOString().slice(11, 19)}] ${message}`);
}

interface TopicContext {
  topic_title: string;
  blurb: string;
  phase_title: string;
  roadmap_title: string;
}

function loadContext(topicId: string): TopicContext | null {
  return row<TopicContext>(
    db
      .prepare(
        `SELECT t.title AS topic_title, t.blurb, ph.title AS phase_title, r.title AS roadmap_title
           FROM topics t
           JOIN phases ph  ON ph.id = t.phase_id
           JOIN roadmaps r ON r.id = t.roadmap_id
          WHERE t.id = ?`,
      )
      .get(topicId),
  );
}

/** Answers one follow-up question inside a lesson. Cheap and fast. */
async function runQAJob(job: { id: string; target_id: string; attempts: number }): Promise<boolean> {
  const ctx = getQAJobContext(job.target_id);
  if (!ctx) {
    finishJob(job.id, 'failed', 'question no longer exists');
    return true;
  }

  setQAStatus(job.target_id, 'running');
  state.current = {
    kind: 'qa',
    title: `Q: ${ctx.question.slice(0, 60)}`,
    phase: ctx.topic_title,
    roadmap: '',
    startedAt: Date.now(),
    step: null,
    stepCount: 0,
  };

  try {
    const result = await answerQuestion({
      topicTitle: ctx.topic_title,
      lessonOrGuide: ctx.material,
      history: getQAHistory(ctx.topic_id, job.target_id),
      question: ctx.question,
    });
    saveQAAnswer(job.target_id, result.answer_md);
    finishJob(job.id, 'done');
    log(`✓ Q&A on ${ctx.topic_title}${costLine()}`);
  } catch (err) {
    const message = err instanceof AgentError ? err.message : String(err);
    if (err instanceof AgentError && err.kind === 'limit') {
      releaseJob(job.id);
      setQAStatus(job.target_id, 'pending');
      state.pausedUntil = Date.now() + LIMIT_BACKOFF_MS;
      state.lastLimitMessage = message;
      state.current = null;
      return false;
    }
    finishJob(job.id, job.attempts < 1 ? 'queued' : 'failed', message);
    setQAStatus(job.target_id, job.attempts < 1 ? 'pending' : 'failed', message);
    log(`✗ Q&A on ${ctx.topic_title} — ${message}`);
  }
  state.current = null;
  return true;
}

/** True when the user has asked for a lesson that hasn't started yet. */
function hasQueuedLesson(): boolean {
  return (
    row<{ n: number }>(
      db.prepare("SELECT COUNT(*) AS n FROM jobs WHERE kind='lesson' AND status='queued'").get(),
    )?.n ?? 0
  ) > 0;
}

/** Interactive work the user is waiting on — exempt from the budget ceiling. */
function hasInteractiveJob(): boolean {
  return (
    row<{ n: number }>(
      db.prepare("SELECT COUNT(*) AS n FROM jobs WHERE kind IN ('lesson','qa') AND status='queued'").get(),
    )?.n ?? 0
  ) > 0;
}

/**
 * Writes the full lesson for one topic — the expensive, user-requested call:
 * Opus 4.8 at high effort, with Mermaid diagrams doing the explaining.
 */
async function runLessonJob(job: { id: string; target_id: string; attempts: number }): Promise<boolean> {
  const ctx = getLessonContext(job.target_id);
  if (!ctx) {
    finishJob(job.id, 'failed', 'topic no longer exists');
    return true;
  }

  const startedAt = Date.now();
  const lessonModel = modelFor('lesson');
  state.current = {
    kind: 'lesson',
    title: ctx.topic_title,
    phase: ctx.phase_title,
    roadmap: ctx.roadmap_title,
    startedAt,
    step: `writing with ${lessonModel}`,
    stepCount: 0,
  };
  setLessonStatus(job.target_id, 'running');
  log(`▸ ${ctx.topic_title} — writing lesson (${lessonModel})`);

  try {
    const neighbours = getNeighbourTopics(ctx.roadmap_id, ctx.idx);
    // Ground the lesson in the real sources already gathered for this topic.
    const resources = getTopicResources(job.target_id).map((r) => ({
      title: r.title,
      url: r.url,
      source: r.source,
    }));
    // A one-shot correction hint for a rewrite, cleared once consumed so the
    // next plain regenerate starts fresh.
    const feedback = kvGet(`lesson_feedback:${job.target_id}`) || undefined;

    const lesson = await generateLesson({
      roadmapTitle: ctx.roadmap_title,
      phaseTitle: ctx.phase_title,
      topicTitle: ctx.topic_title,
      blurb: ctx.blurb,
      earlierTopics: neighbours.earlier,
      laterTopics: neighbours.later,
      resources,
      feedback,
    });
    if (feedback) kvSet(`lesson_feedback:${job.target_id}`, '');

    const diagrams = countDiagrams(lesson.content_md);
    const words = countWords(lesson.content_md);
    saveLesson(job.target_id, lesson.content_md, lessonModel, diagrams, words);
    finishJob(job.id, 'done');

    const secs = Math.round((Date.now() - startedAt) / 1000);
    log(`✓ ${ctx.topic_title} — lesson: ${words} words, ${diagrams} diagrams, ${secs}s${costLine()}`);
  } catch (err) {
    const message = err instanceof AgentError ? err.message : String(err);

    if (err instanceof AgentError && err.kind === 'limit') {
      // Don't consume an attempt, but do surface it — the user is waiting.
      releaseJob(job.id);
      setLessonStatus(job.target_id, 'pending', message);
      state.pausedUntil = Date.now() + LIMIT_BACKOFF_MS;
      state.lastLimitMessage = message;
      log(`⏸ usage limit hit while writing a lesson — will retry`);
      state.current = null;
      return false;
    }

    if (job.attempts < 2) {
      finishJob(job.id, 'queued');
      setLessonStatus(job.target_id, 'pending');
    } else {
      finishJob(job.id, 'failed', message);
      setLessonStatus(job.target_id, 'failed', message);
    }
    log(`✗ ${ctx.topic_title} lesson — ${job.attempts < 2 ? 'retrying' : 'failed'}: ${message}`);
  }
  state.current = null;
  return true;
}

/** Regenerates a topic's review cards with the richer question formats. */
async function runCardsJob(job: { id: string; target_id: string; attempts: number }): Promise<boolean> {
  const ctx = getCardsContext(job.target_id);
  if (!ctx) {
    finishJob(job.id, 'failed', 'topic no longer exists');
    return true;
  }

  const startedAt = Date.now();
  state.current = {
    kind: 'cards',
    title: ctx.topic_title,
    phase: ctx.phase_title,
    roadmap: ctx.roadmap_title,
    startedAt,
    step: 'writing review questions',
    stepCount: 0,
  };
  log(`▸ ${ctx.topic_title} — writing review cards`);

  try {
    // Prefer the full lesson as source material; fall back to the short guide.
    const material = getLessonMaterial(job.target_id) ?? ctx.guide_md ?? '';
    const result = sanitizeCards(
      await generateCards({
        roadmapTitle: ctx.roadmap_title,
        phaseTitle: ctx.phase_title,
        topicTitle: ctx.topic_title,
        blurb: ctx.blurb,
        material,
      }),
    );

    saveCards(job.target_id, {
      cards: result.cards.map((c) => ({
        kind: c.kind,
        context: c.context,
        question: c.question,
        choices: c.choices,
        answer_idxs: c.answer_idxs,
        answer: c.answer,
        why: c.why,
      })),
    });
    finishJob(job.id, 'done');

    const open = result.cards.filter((c) => c.choices.length === 0).length;
    const secs = Math.round((Date.now() - startedAt) / 1000);
    log(`✓ ${ctx.topic_title} — ${result.cards.length} cards (${open} open), ${secs}s${costLine()}`);
  } catch (err) {
    const message = err instanceof AgentError ? err.message : String(err);
    if (err instanceof AgentError && err.kind === 'limit') {
      releaseJob(job.id);
      state.pausedUntil = Date.now() + LIMIT_BACKOFF_MS;
      state.lastLimitMessage = message;
      state.current = null;
      return false;
    }
    finishJob(job.id, job.attempts < 2 ? 'queued' : 'failed', message);
    log(`✗ ${ctx.topic_title} cards — ${job.attempts < 2 ? 'retrying' : 'failed'}: ${message}`);
  }
  state.current = null;
  return true;
}

/**
 * Designs the practice project that closes a phase. Cheap next to enrichment —
 * no web research, so it adds well under a minute at the end of each section.
 */
async function runProjectJob(job: { id: string; target_id: string; attempts: number }): Promise<boolean> {
  const ctx = getProjectContext(job.target_id);
  if (!ctx) {
    finishJob(job.id, 'failed', 'phase no longer exists');
    return true;
  }

  const startedAt = Date.now();
  state.current = {
    kind: 'project',
    title: `${ctx.phase_title} — practice project`,
    phase: ctx.phase_title,
    roadmap: ctx.roadmap_title,
    startedAt,
    step: null,
    stepCount: 0,
  };
  log(`▸ ${ctx.phase_title} — designing practice project`);

  try {
    const project = await generateProject({
      roadmapTitle: ctx.roadmap_title,
      roadmapSummary: ctx.roadmap_summary,
      phaseTitle: ctx.phase_title,
      phaseSummary: ctx.phase_summary,
      topics: getPhaseTopics(job.target_id),
      earlierPhases: getEarlierPhaseTitles(ctx.roadmap_id, ctx.phase_idx),
    });

    saveProject(job.target_id, ctx.roadmap_id, {
      title: project.title,
      pitch: project.pitch,
      brief_md: project.brief_md,
      est_hours: project.est_hours,
      stretch: project.stretch,
      tasks: project.tasks,
    });
    finishJob(job.id, 'done');

    const secs = Math.round((Date.now() - startedAt) / 1000);
    log(`✓ ${ctx.phase_title} → project "${project.title}" (${project.tasks.length} tasks, ${secs}s${costLine()})`);
  } catch (err) {
    const message = err instanceof AgentError ? err.message : String(err);

    if (err instanceof AgentError && err.kind === 'limit') {
      releaseJob(job.id);
      setProjectStatus(job.target_id, 'pending');
      state.pausedUntil = Date.now() + LIMIT_BACKOFF_MS;
      state.lastLimitMessage = message;
      log(`⏸ usage limit reached — pausing until ${new Date(state.pausedUntil).toISOString()}`);
      return false;
    }

    if (job.attempts < 2) {
      finishJob(job.id, 'queued');
      setProjectStatus(job.target_id, 'pending');
    } else {
      finishJob(job.id, 'failed', message);
      setProjectStatus(job.target_id, 'failed', message);
    }
    log(`✗ ${ctx.phase_title} project — ${job.attempts < 2 ? 'retrying' : 'failed'}: ${message}`);
  }
  state.current = null;
  return true;
}

async function runOne(): Promise<boolean> {
  // The budget ceiling exists to stop *background research* quietly eating the
  // session — it must not veto a lesson the user explicitly clicked for. So the
  // gate is checked only when there is no lesson waiting.
  if (!hasInteractiveJob()) {
    const budget = overBudget();
    if (budget.over) {
      // Announce once per episode; `holdLogged` resets as soon as work resumes.
      if (!state.holdLogged) {
        state.holdLogged = true;
        log(
          `⏸ holding enrichment — ${budget.why}` +
            `${budget.resetsAt ? ` (window resets ${budget.resetsAt})` : ''}`,
        );
      }
      return false;
    }
    state.holdLogged = false;
  }

  // Lesson jobs carry sort_key -1, so claimNextJob returns them first.
  const job = claimNextJob();
  if (!job) return false;

  if (job.kind === 'qa') return runQAJob(job);
  if (job.kind === 'lesson') return runLessonJob(job);
  if (job.kind === 'cards') return runCardsJob(job);
  if (job.kind === 'project') return runProjectJob(job);

  const ctx = loadContext(job.target_id);
  if (!ctx) {
    // Topic was deleted between enqueue and claim.
    finishJob(job.id, 'failed', 'topic no longer exists');
    return true;
  }

  const startedAt = Date.now();
  const remaining = countQueued();
  state.current = {
    kind: 'enrich',
    title: ctx.topic_title,
    phase: ctx.phase_title,
    roadmap: ctx.roadmap_title,
    startedAt,
    step: null,
    stepCount: 0,
  };
  log(`▸ ${ctx.topic_title} — researching (${remaining} queued)`);

  try {
    const result = await enrichTopic(
      {
        roadmapTitle: ctx.roadmap_title,
        phaseTitle: ctx.phase_title,
        topicTitle: ctx.topic_title,
        blurb: ctx.blurb,
      },
      (e) => {
        // One line per web search/fetch, so `tail -f` shows real progress
        // instead of a two-minute silence per topic.
        if (e.type === 'tool' && e.detail) {
          log(`    ${e.name}: ${e.detail}`);
          if (state.current) {
            state.current.step = `${e.name}: ${e.detail}`;
            state.current.stepCount += 1;
          }
        }
      },
    );
    const clean = sanitize(result);
    saveEnrichment(job.target_id, clean);
    finishJob(job.id, 'done');

    const secs = Math.round((Date.now() - startedAt) / 1000);
    const util = latestRateLimit()?.utilization;
    log(
      `✓ ${ctx.topic_title} — ${clean.resources.length} resources, ` +
        `${clean.flashcards.length + clean.quiz.length} cards, ${secs}s` +
        `${costLine()}${typeof util === 'number' ? ` · plan ${util}%` : ''}`,
    );
  } catch (err) {
    const message = err instanceof AgentError ? err.message : String(err);

    // An account-wide usage limit says nothing about this topic. Put the job
    // back untouched (no attempt consumed) and stand the whole queue down —
    // otherwise every remaining topic burns its retries in seconds and gets
    // marked permanently failed for a condition that clears on its own.
    if (err instanceof AgentError && err.kind === 'limit') {
      releaseJob(job.id);
      setEnrichStatus(job.target_id, 'pending');
      state.pausedUntil = Date.now() + LIMIT_BACKOFF_MS;
      state.lastLimitMessage = message;
      log(`⏸ usage limit reached — pausing until ${new Date(state.pausedUntil).toISOString()}`);
      log(`    ${message}`);
      return false; // stop this worker; drain() will not start another
    }

    // One retry, then give up and surface the error in the topic drawer.
    if (job.attempts < 2) {
      finishJob(job.id, 'queued');
      setEnrichStatus(job.target_id, 'pending');
    } else {
      finishJob(job.id, 'failed', message);
      setEnrichStatus(job.target_id, 'failed', message);
    }
    log(`✗ ${ctx.topic_title} — ${job.attempts < 2 ? 'retrying' : 'failed'}: ${message}`);
  }
  state.current = null;
  return true;
}

async function drain(): Promise<void> {
  if (Date.now() < state.pausedUntil) return;

  // Also bail on the utilization ceiling. Without this the loop below spawns a
  // worker, runOne() declines on budget and returns false, the worker exits,
  // countQueued() is still non-zero — and it spins, pinning a core and writing
  // the same log line millions of times.
  //
  // A user-requested lesson is exempt: the ceiling governs background research,
  // not something the user is sitting and waiting for.
  if (overBudget().over && !hasInteractiveJob()) return;

  while (state.active < CONCURRENCY) {
    state.active += 1;
    void (async () => {
      try {
        // Keep this worker slot busy until the queue is empty.
        while (await runOne()) {
          /* next job */
        }
      } finally {
        state.active -= 1;
      }
    })();
    // Give the loop above a tick to claim a job before deciding to spawn more,
    // so an empty queue doesn't spin up CONCURRENCY no-op workers.
    await new Promise((r) => setImmediate(r));
    if (countQueued() === 0) break;
  }
}

/** Safe to call as often as you like — it no-ops when the pool is already full. */
export function kickQueue(): void {
  if (!state.started) {
    state.started = true;
    // Print routing once per process so a misconfigured proxy is obvious in the
    // log rather than surfacing as mysterious connection failures.
    log(`worker starting — Claude requests ${proxyDescription()}`);
    requeueStaleJobs();
  }
  void drain();
}
