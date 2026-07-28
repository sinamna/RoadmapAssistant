import { db, newId, nowIso, row, rows } from './db.ts';
import type {
  Card,
  DueCard,
  Edge,
  EnrichStatus,
  Phase,
  Resource,
  Roadmap,
  RoadmapDetail,
  Topic,
  TopicStatus,
  TopicWithStatus,
} from './types.ts';

/**
 * Decode the handful of HTML entities models occasionally emit in titles and
 * prose (e.g. "PKI &amp; Identity"), so stored text is plain. `&amp;` is decoded
 * last so an already-escaped "&amp;lt;" doesn't collapse into a tag.
 */
/** Correct indices for a card row: the multi-select JSON if present, else the
 *  single legacy index, else null (an open question). */
function parseAnswerIdxs(r: { answer_idxs: string | null; answer_idx: number | null }): number[] | null {
  if (r.answer_idxs) {
    try {
      const a = JSON.parse(r.answer_idxs);
      if (Array.isArray(a)) {
        const nums = a.filter((n): n is number => typeof n === 'number');
        if (nums.length) return nums;
      }
    } catch {
      /* fall through to the legacy single index */
    }
  }
  return r.answer_idx != null ? [r.answer_idx] : null;
}

export function decodeEntities(s: string): string {
  if (!s || s.indexOf('&') === -1) return s;
  return s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#0*39;/g, "'")
    .replace(/&#x0*27;/gi, "'")
    .replace(/&apos;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&');
}

/* ------------------------------------------------------------------ roadmaps */

export interface RoadmapSummaryRow extends Roadmap {
  topic_count: number;
  done_count: number;
}

export function listRoadmaps(): RoadmapSummaryRow[] {
  return rows<RoadmapSummaryRow>(
    db
      .prepare(
        `SELECT r.*,
                (SELECT COUNT(*) FROM topics t WHERE t.roadmap_id = r.id) AS topic_count,
                (SELECT COUNT(*) FROM topics t
                   JOIN progress p ON p.topic_id = t.id
                  WHERE t.roadmap_id = r.id AND p.status = 'done')       AS done_count
           FROM roadmaps r
          ORDER BY r.created_at DESC`,
      )
      .all(),
  );
}

export function getRoadmapDetail(id: string): RoadmapDetail | null {
  const roadmap = row<Roadmap>(db.prepare('SELECT * FROM roadmaps WHERE id = ?').get(id));
  if (!roadmap) return null;

  const phases = rows<Phase>(
    db.prepare('SELECT * FROM phases WHERE roadmap_id = ? ORDER BY idx').all(id),
  );

  const topics = rows<TopicWithStatus>(
    db
      .prepare(
        `SELECT t.*,
                COALESCE(p.status, 'todo') AS status,
                (SELECT COUNT(*) FROM resources r WHERE r.topic_id = t.id) AS resource_count
           FROM topics t
           LEFT JOIN progress p ON p.topic_id = t.id
          WHERE t.roadmap_id = ?
          ORDER BY t.idx`,
      )
      .all(id),
  );

  const edges = rows<Edge>(
    db
      .prepare('SELECT from_topic_id, to_topic_id FROM topic_edges WHERE roadmap_id = ?')
      .all(id),
  );

  return { roadmap, phases, topics, edges, projects: getRoadmapProjects(id) };
}

export function deleteRoadmap(id: string): void {
  db.prepare('DELETE FROM roadmaps WHERE id = ?').run(id);
}

/* ---------------------------------------------------------- skeleton persist */

export interface SkeletonInput {
  prompt: string;
  title: string;
  summary: string;
  phases: {
    title: string;
    summary: string;
    topics: { slug: string; title: string; blurb: string; importance: 'core' | 'optional' }[];
  }[];
  edges: [string, string][];
}

/**
 * Writes a generated skeleton and queues one enrichment job per topic.
 * Edges reference topics by slug; unknown or self-referencing slugs are dropped
 * rather than failing the whole write — the model occasionally invents one.
 */
export function insertSkeleton(input: SkeletonInput): string {
  const roadmapId = newId('rm');
  const ts = nowIso();

  db.exec('BEGIN');
  try {
    db.prepare(
      'INSERT INTO roadmaps (id, title, summary, prompt, status, created_at) VALUES (?,?,?,?,?,?)',
    ).run(roadmapId, decodeEntities(input.title), decodeEntities(input.summary), input.prompt, 'ready', ts);

    const insertPhase = db.prepare(
      'INSERT INTO phases (id, roadmap_id, idx, title, summary) VALUES (?,?,?,?,?)',
    );
    const insertTopic = db.prepare(
      `INSERT INTO topics (id, roadmap_id, phase_id, idx, slug, title, blurb, importance)
       VALUES (?,?,?,?,?,?,?,?)`,
    );
    const insertProgress = db.prepare(
      'INSERT INTO progress (topic_id, status, updated_at) VALUES (?,?,?)',
    );
    const insertJob = db.prepare(
      'INSERT INTO jobs (id, kind, target_id, status, sort_key, created_at, updated_at) VALUES (?,?,?,?,?,?,?)',
    );
    const insertEdge = db.prepare(
      'INSERT OR IGNORE INTO topic_edges (roadmap_id, from_topic_id, to_topic_id) VALUES (?,?,?)',
    );

    const idBySlug = new Map<string, string>();
    let topicIdx = 0;

    input.phases.forEach((phase, pi) => {
      const phaseId = newId('ph');
      insertPhase.run(phaseId, roadmapId, pi, decodeEntities(phase.title), decodeEntities(phase.summary));
      for (const topic of phase.topics) {
        if (idBySlug.has(topic.slug)) continue; // model emitted a duplicate slug
        const topicId = newId('tp');
        idBySlug.set(topic.slug, topicId);
        insertTopic.run(
          topicId,
          roadmapId,
          phaseId,
          topicIdx++,
          topic.slug,
          decodeEntities(topic.title),
          decodeEntities(topic.blurb),
          topic.importance,
        );
        insertProgress.run(topicId, 'todo', ts);
        insertJob.run(newId('job'), 'enrich', topicId, 'queued', topicIdx - 1, ts, ts);
      }
    });

    for (const [from, to] of input.edges) {
      const a = idBySlug.get(from);
      const b = idBySlug.get(to);
      if (!a || !b || a === b) continue;
      insertEdge.run(roadmapId, a, b);
    }

    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  return roadmapId;
}

/* -------------------------------------------------------------------- topics */

export function getTopic(id: string): Topic | null {
  return row<Topic>(db.prepare('SELECT * FROM topics WHERE id = ?').get(id));
}

/** Just the roadmap's identity + goal, for the "why am I learning this" link. */
export function getRoadmapMeta(
  id: string,
): { id: string; title: string; summary: string; prompt: string } | null {
  return row(db.prepare('SELECT id, title, summary, prompt FROM roadmaps WHERE id = ?').get(id));
}

export function getTopicResources(topicId: string): Resource[] {
  return rows<Resource>(
    db.prepare('SELECT * FROM resources WHERE topic_id = ? ORDER BY idx').all(topicId),
  );
}

export function getTopicStatus(topicId: string): TopicStatus {
  const r = row<{ status: TopicStatus }>(
    db.prepare('SELECT status FROM progress WHERE topic_id = ?').get(topicId),
  );
  return r?.status ?? 'todo';
}

/**
 * Sets a topic's status. Marking `done` wakes its dormant cards so they enter
 * the review queue immediately; moving off `done` puts them back to sleep so an
 * un-checked topic stops generating reviews.
 */
export function setTopicStatus(topicId: string, status: TopicStatus): void {
  const ts = nowIso();
  db.prepare(
    `INSERT INTO progress (topic_id, status, completed_at, updated_at) VALUES (?,?,?,?)
     ON CONFLICT(topic_id) DO UPDATE SET status = excluded.status,
                                         completed_at = excluded.completed_at,
                                         updated_at = excluded.updated_at`,
  ).run(topicId, status, status === 'done' ? ts : null, ts);

  if (status === 'done') {
    db.prepare(
      `UPDATE reviews SET due_at = ?
        WHERE due_at IS NULL
          AND card_id IN (SELECT id FROM cards WHERE topic_id = ?)`,
    ).run(ts, topicId);
  } else {
    // Only un-schedule cards that were never actually reviewed, so real review
    // history survives a status toggle.
    db.prepare(
      `UPDATE reviews SET due_at = NULL
        WHERE reps = 0
          AND card_id IN (SELECT id FROM cards WHERE topic_id = ?)`,
    ).run(topicId);
  }
}

/* ---------------------------------------------------------------- enrichment */

export interface EnrichmentInput {
  guide_md: string;
  resources: {
    kind: string;
    title: string;
    url: string;
    source: string;
    duration_min?: number | null;
    why: string;
  }[];
  flashcards: { front: string; back: string }[];
  quiz: { question: string; choices: string[]; answer_idx: number; explanation: string }[];
}

/**
 * Replaces a topic's generated content. If the topic is already marked done, the
 * new cards go straight into the review queue; otherwise they stay dormant until
 * it is.
 */
export function saveEnrichment(topicId: string, data: EnrichmentInput): void {
  const wasDone = getTopicStatus(topicId) === 'done';
  const ts = nowIso();

  db.exec('BEGIN');
  try {
    db.prepare(
      'UPDATE topics SET guide_md = ?, enrich_status = ?, enrich_error = NULL WHERE id = ?',
    ).run(data.guide_md, 'done', topicId);

    db.prepare('DELETE FROM resources WHERE topic_id = ?').run(topicId);
    const insertResource = db.prepare(
      `INSERT INTO resources (id, topic_id, idx, kind, title, url, source, duration_min, why)
       VALUES (?,?,?,?,?,?,?,?,?)`,
    );
    data.resources.forEach((r, i) => {
      insertResource.run(
        newId('rs'),
        topicId,
        i,
        r.kind,
        r.title,
        r.url,
        r.source,
        r.duration_min ?? null,
        r.why,
      );
    });

    db.prepare('DELETE FROM cards WHERE topic_id = ?').run(topicId);
    const insertCard = db.prepare(
      `INSERT INTO cards (id, topic_id, kind, front, back, choices_json, answer_idx, explanation)
       VALUES (?,?,?,?,?,?,?,?)`,
    );
    const insertReview = db.prepare('INSERT INTO reviews (card_id, due_at) VALUES (?,?)');
    const dueAt = wasDone ? ts : null;

    for (const c of data.flashcards) {
      const id = newId('cd');
      insertCard.run(id, topicId, 'flash', c.front, c.back, null, null, '');
      insertReview.run(id, dueAt);
    }
    for (const q of data.quiz) {
      const id = newId('cd');
      insertCard.run(
        id,
        topicId,
        'quiz',
        q.question,
        q.choices[q.answer_idx] ?? '',
        JSON.stringify(q.choices),
        q.answer_idx,
        q.explanation,
      );
      insertReview.run(id, dueAt);
    }

    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export function setEnrichStatus(topicId: string, status: string, error?: string): void {
  db.prepare('UPDATE topics SET enrich_status = ?, enrich_error = ? WHERE id = ?').run(
    status,
    error ?? null,
    topicId,
  );
}

/* -------------------------------------------------------------------- review */

export function countDue(): number {
  const r = row<{ n: number }>(
    db
      .prepare('SELECT COUNT(*) AS n FROM reviews WHERE due_at IS NOT NULL AND due_at <= ?')
      .get(nowIso()),
  );
  return r?.n ?? 0;
}

export function getDueCards(limit = 40): DueCard[] {
  const found = rows<Card & { topic_title: string; roadmap_title: string }>(
    db
      .prepare(
        `SELECT c.*, t.title AS topic_title, r.title AS roadmap_title
           FROM reviews v
           JOIN cards c    ON c.id = v.card_id
           JOIN topics t   ON t.id = c.topic_id
           JOIN roadmaps r ON r.id = t.roadmap_id
          WHERE v.due_at IS NOT NULL AND v.due_at <= ?
          ORDER BY v.due_at
          LIMIT ?`,
      )
      .all(nowIso(), limit),
  );

  return found.map((r) => ({
    ...r,
    choices: r.choices_json ? (JSON.parse(r.choices_json) as string[]) : null,
    answerIdxs: parseAnswerIdxs(r),
  }));
}

/* -------------------------------------------------------------- mastery */

/**
 * How well a topic is actually understood, derived from spaced-repetition
 * performance rather than a "done" checkbox. `score` is 0..1 (null when the
 * topic has no cards yet); the counts let the UI say *why* (never studied vs
 * studied-but-shaky).
 */
export interface TopicMastery {
  cards: number;
  reviewed: number; // cards reviewed at least once
  due: number; // cards due for review now
  lapses: number; // total times cards here have been forgotten
  score: number | null;
}

interface CardReviewRow {
  topic_id: string;
  reps: number | null;
  lapses: number | null;
  interval_days: number | null;
  due_at: string | null;
}

/**
 * A single card's strength, 0..1, from its SRS state. A card reviewed out to a
 * ~3-week interval with no lapses is solid; one never studied, or repeatedly
 * forgotten, is near zero. Deliberately simple and explainable — a proxy, not a
 * memory model.
 */
function cardStrength(r: CardReviewRow): number {
  const reps = r.reps ?? 0;
  if (reps <= 0) return 0; // never studied
  let s = Math.min(1, (r.interval_days ?? 0) / 21); // ~3 weeks ≈ established
  if ((r.lapses ?? 0) > 0) s *= 0.75; // a history of forgetting counts against it
  return Math.max(0, Math.min(1, s));
}

function aggregateMastery(cardsForTopic: CardReviewRow[], now: string): TopicMastery {
  const cards = cardsForTopic.length;
  if (cards === 0) return { cards: 0, reviewed: 0, due: 0, lapses: 0, score: null };
  let reviewed = 0;
  let due = 0;
  let lapses = 0;
  let sum = 0;
  for (const r of cardsForTopic) {
    if ((r.reps ?? 0) > 0) reviewed++;
    if (r.due_at !== null && r.due_at <= now) due++;
    lapses += r.lapses ?? 0;
    sum += cardStrength(r);
  }
  return { cards, reviewed, due, lapses, score: sum / cards };
}

const MASTERY_SQL = `
  SELECT c.topic_id AS topic_id, v.reps, v.lapses, v.interval_days, v.due_at
    FROM cards c
    LEFT JOIN reviews v ON v.card_id = c.id`;

/** Per-topic mastery for a whole roadmap, keyed by topic id. */
export function getRoadmapMastery(roadmapId: string): Record<string, TopicMastery> {
  const found = rows<CardReviewRow>(
    db
      .prepare(`${MASTERY_SQL} JOIN topics t ON t.id = c.topic_id WHERE t.roadmap_id = ?`)
      .all(roadmapId),
  );
  const now = nowIso();
  const byTopic = new Map<string, CardReviewRow[]>();
  for (const r of found) {
    const arr = byTopic.get(r.topic_id);
    if (arr) arr.push(r);
    else byTopic.set(r.topic_id, [r]);
  }
  const out: Record<string, TopicMastery> = {};
  for (const [topicId, arr] of byTopic) out[topicId] = aggregateMastery(arr, now);
  return out;
}

/** Mastery for one topic. */
export function getTopicMastery(topicId: string): TopicMastery {
  const found = rows<CardReviewRow>(
    db.prepare(`${MASTERY_SQL} WHERE c.topic_id = ?`).all(topicId),
  );
  return aggregateMastery(found, nowIso());
}

export interface ReviewRow {
  card_id: string;
  ease: number;
  interval_days: number;
  reps: number;
  lapses: number;
  due_at: string | null;
  last_reviewed_at: string | null;
}

export function getReview(cardId: string): ReviewRow | null {
  return row<ReviewRow>(db.prepare('SELECT * FROM reviews WHERE card_id = ?').get(cardId));
}

export function saveReview(r: ReviewRow, grade: number): void {
  db.exec('BEGIN');
  try {
    db.prepare(
      `UPDATE reviews SET ease=?, interval_days=?, reps=?, lapses=?, due_at=?, last_reviewed_at=?
        WHERE card_id = ?`,
    ).run(r.ease, r.interval_days, r.reps, r.lapses, r.due_at, r.last_reviewed_at, r.card_id);
    db.prepare('INSERT INTO review_log (card_id, grade, reviewed_at) VALUES (?,?,?)').run(
      r.card_id,
      grade,
      nowIso(),
    );
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

/** Distinct days with at least one review, most recent first — used for the streak. */
export function reviewDays(limit = 60): string[] {
  return rows<{ day: string }>(
    db
      .prepare(
        `SELECT DISTINCT substr(reviewed_at, 1, 10) AS day
           FROM review_log ORDER BY day DESC LIMIT ?`,
      )
      .all(limit),
  ).map((r) => r.day);
}

/* -------------------------------------------------------------- today */

export interface TodayTopic {
  id: string;
  title: string;
  blurb: string;
  roadmapId: string;
  roadmapTitle: string;
  phaseTitle: string;
  goal: string;
  reason: string;
  hasLesson: boolean;
}

export interface TodayShaky {
  topicId: string;
  title: string;
  roadmapId: string;
  roadmapTitle: string;
  score: number;
  due: number;
}

export interface TodayProject {
  phaseId: string;
  roadmapId: string;
  roadmapTitle: string;
  title: string;
  done: number;
  total: number;
  phaseDoneFraction: number;
}

export interface TodaySession {
  due: number;
  streak: number;
  nextTopic: TodayTopic | null;
  shaky: TodayShaky[];
  project: TodayProject | null;
}

/** Current consecutive-day review streak, counting today or yesterday as live. */
function currentStreak(): number {
  const days = reviewDays(400); // 'YYYY-MM-DD', most recent first
  if (days.length === 0) return 0;
  const dayMs = 86_400_000;
  const today = new Date(nowIso().slice(0, 10) + 'T00:00:00Z').getTime();
  // The streak is live if the most recent review was today or yesterday.
  const newest = new Date(days[0] + 'T00:00:00Z').getTime();
  if (today - newest > dayMs) return 0;
  let streak = 1;
  for (let i = 1; i < days.length; i++) {
    const prev = new Date(days[i - 1] + 'T00:00:00Z').getTime();
    const cur = new Date(days[i] + 'T00:00:00Z').getTime();
    if (prev - cur === dayMs) streak++;
    else break;
  }
  return streak;
}

interface NextTopicRow {
  id: string;
  title: string;
  blurb: string;
  roadmap_id: string;
  roadmap_title: string;
  goal: string;
  phase_title: string;
  has_lesson: number;
  prereqs: number;
  prereqs_done: number;
}

/**
 * The single best topic to learn next: the earliest ready (enriched), not-yet-
 * done topic, preferring one whose prerequisites are all satisfied so the graph
 * is respected rather than ignored.
 */
function pickNextTopic(): TodayTopic | null {
  const candidates = rows<NextTopicRow>(
    db
      .prepare(
        `SELECT t.id, t.title, t.blurb, t.roadmap_id,
                r.title AS roadmap_title, r.summary AS goal, ph.title AS phase_title,
                (SELECT COUNT(*) FROM lessons l WHERE l.topic_id = t.id AND l.status = 'done') AS has_lesson,
                (SELECT COUNT(*) FROM topic_edges e WHERE e.to_topic_id = t.id) AS prereqs,
                (SELECT COUNT(*) FROM topic_edges e
                   JOIN progress pp ON pp.topic_id = e.from_topic_id
                  WHERE e.to_topic_id = t.id AND pp.status IN ('done','skip')) AS prereqs_done
           FROM topics t
           JOIN roadmaps r ON r.id = t.roadmap_id
           JOIN phases ph  ON ph.id = t.phase_id
           LEFT JOIN progress p ON p.topic_id = t.id
          WHERE t.enrich_status = 'done'
            AND COALESCE(p.status, 'todo') NOT IN ('done', 'skip')
          ORDER BY r.created_at DESC, ph.idx ASC, t.idx ASC`,
      )
      .all(),
  );
  if (candidates.length === 0) return null;

  const ready = candidates.find((c) => c.prereqs === 0 || c.prereqs_done >= c.prereqs);
  const chosen = ready ?? candidates[0];
  const gated = !ready;

  return {
    id: chosen.id,
    title: chosen.title,
    blurb: chosen.blurb,
    roadmapId: chosen.roadmap_id,
    roadmapTitle: chosen.roadmap_title,
    phaseTitle: chosen.phase_title,
    goal: chosen.goal,
    hasLesson: chosen.has_lesson > 0,
    reason: gated
      ? 'Next in order — some prerequisites are still open'
      : chosen.prereqs > 0
        ? 'Prerequisites done — you’re ready for this'
        : 'Next up',
  };
}

interface ShakyRow {
  topic_id: string;
  title: string;
  roadmap_id: string;
  roadmap_title: string;
  reps: number | null;
  lapses: number | null;
  interval_days: number | null;
  due_at: string | null;
}

/** Topics you've studied but don't retain well — the ones worth revisiting. */
function pickShaky(limit = 4): TodayShaky[] {
  const found = rows<ShakyRow>(
    db.prepare(
      `SELECT c.topic_id AS topic_id, t.title AS title, t.roadmap_id AS roadmap_id,
              r.title AS roadmap_title, v.reps, v.lapses, v.interval_days, v.due_at
         FROM cards c
         JOIN topics t   ON t.id = c.topic_id
         JOIN roadmaps r ON r.id = t.roadmap_id
         LEFT JOIN reviews v ON v.card_id = c.id`,
    ).all(),
  );
  const now = nowIso();
  const byTopic = new Map<string, { title: string; roadmapId: string; roadmapTitle: string; cards: CardReviewRow[] }>();
  for (const r of found) {
    const entry = byTopic.get(r.topic_id) ?? {
      title: r.title,
      roadmapId: r.roadmap_id,
      roadmapTitle: r.roadmap_title,
      cards: [],
    };
    entry.cards.push({
      topic_id: r.topic_id,
      reps: r.reps,
      lapses: r.lapses,
      interval_days: r.interval_days,
      due_at: r.due_at,
    });
    byTopic.set(r.topic_id, entry);
  }

  const shaky: TodayShaky[] = [];
  for (const [topicId, entry] of byTopic) {
    const m = aggregateMastery(entry.cards, now);
    // Studied at least a little, but weak — that's what "shaky" means.
    if (m.reviewed > 0 && m.score !== null && m.score < 0.5) {
      shaky.push({
        topicId,
        title: entry.title,
        roadmapId: entry.roadmapId,
        roadmapTitle: entry.roadmapTitle,
        score: m.score,
        due: m.due,
      });
    }
  }
  shaky.sort((a, b) => a.score - b.score);
  return shaky.slice(0, limit);
}

/**
 * A project worth nudging: the phase whose topics are furthest along but whose
 * practice build isn't finished — the moment to turn reading into doing.
 */
function pickProject(): TodayProject | null {
  const found = rows<{
    phase_id: string;
    roadmap_id: string;
    roadmap_title: string;
    title: string;
    total: number;
    done: number;
    topic_total: number;
    topic_done: number;
  }>(
    db.prepare(
      `SELECT pr.phase_id, pr.roadmap_id, r.title AS roadmap_title, pr.title,
              (SELECT COUNT(*) FROM project_tasks pt WHERE pt.project_id = pr.id) AS total,
              (SELECT COUNT(*) FROM project_tasks pt WHERE pt.project_id = pr.id AND pt.done = 1) AS done,
              (SELECT COUNT(*) FROM topics t WHERE t.phase_id = pr.phase_id) AS topic_total,
              (SELECT COUNT(*) FROM topics t
                 JOIN progress p ON p.topic_id = t.id
                WHERE t.phase_id = pr.phase_id AND p.status IN ('done','skip')) AS topic_done
         FROM projects pr
         JOIN roadmaps r ON r.id = pr.roadmap_id
        WHERE pr.gen_status = 'done'`,
    ).all(),
  );

  let best: TodayProject | null = null;
  let bestFraction = -1;
  for (const p of found) {
    if (p.total > 0 && p.done >= p.total) continue; // already finished
    const fraction = p.topic_total > 0 ? p.topic_done / p.topic_total : 0;
    if (fraction >= 0.6 && fraction > bestFraction) {
      bestFraction = fraction;
      best = {
        phaseId: p.phase_id,
        roadmapId: p.roadmap_id,
        roadmapTitle: p.roadmap_title,
        title: p.title,
        done: p.done,
        total: p.total,
        phaseDoneFraction: fraction,
      };
    }
  }
  return best;
}

/** Everything the daily "Today" screen assembles into one session. */
export function getTodaySession(): TodaySession {
  return {
    due: countDue(),
    streak: currentStreak(),
    nextTopic: pickNextTopic(),
    shaky: pickShaky(),
    project: pickProject(),
  };
}

/* -------------------------------------------------------------- focus plan */

export interface FocusRoadmap {
  id: string;
  weight: number;
}

export interface FocusPlan {
  id: string;
  name: string;
  roadmaps: FocusRoadmap[];
  topicsPerDay: number;
  startDate: string | null; // 'YYYY-MM-DD'
  endDate: string | null;
  active: boolean;
  createdAt: string;
}

interface FocusPlanRow {
  id: string;
  name: string | null;
  roadmap_ids: string;
  topics_per_day: number;
  start_date: string | null;
  end_date: string | null;
  active: number;
  created_at: string;
}

/** Parses a stored plan. `roadmap_ids` may be an old `["id",…]` array or the
 *  current `[{id,weight},…]`; both are accepted so old plans keep working. */
function parsePlan(r: FocusPlanRow | null | undefined): FocusPlan | null {
  if (!r) return null;
  let roadmaps: FocusRoadmap[] = [];
  try {
    const parsed = JSON.parse(r.roadmap_ids);
    if (Array.isArray(parsed)) {
      roadmaps = parsed
        .map((x): FocusRoadmap | null => {
          if (typeof x === 'string') return { id: x, weight: 1 };
          if (x && typeof x === 'object' && typeof x.id === 'string') {
            return { id: x.id, weight: Number.isFinite(x.weight) ? Math.max(1, x.weight) : 1 };
          }
          return null;
        })
        .filter((x): x is FocusRoadmap => x !== null);
    }
  } catch {
    /* corrupt row — treat as no roadmaps */
  }
  return {
    id: r.id,
    name: r.name ?? '',
    roadmaps,
    topicsPerDay: r.topics_per_day,
    startDate: r.start_date,
    endDate: r.end_date,
    active: r.active === 1,
    createdAt: r.created_at,
  };
}

/** Drop roadmaps that were since deleted so a stale id can't break a plan. */
function withLiveRoadmaps(plan: FocusPlan): FocusPlan {
  const live = new Set(
    rows<{ id: string }>(db.prepare('SELECT id FROM roadmaps').all()).map((r) => r.id),
  );
  return { ...plan, roadmaps: plan.roadmaps.filter((r) => live.has(r.id)) };
}

/** All focus plans, active first, then most-recently-updated. */
export function listFocusPlans(): FocusPlan[] {
  return rows<FocusPlanRow>(
    db.prepare('SELECT * FROM focus_plans ORDER BY active DESC, updated_at DESC').all(),
  )
    .map(parsePlan)
    .filter((p): p is FocusPlan => p !== null)
    .map(withLiveRoadmaps)
    .filter((p) => p.roadmaps.length > 0);
}

/** The active plan (live roadmaps only), or null. */
export function getActiveFocusPlan(): FocusPlan | null {
  const plan = parsePlan(
    row<FocusPlanRow>(
      db.prepare('SELECT * FROM focus_plans WHERE active = 1 ORDER BY updated_at DESC LIMIT 1').get(),
    ),
  );
  if (!plan) return null;
  const live = withLiveRoadmaps(plan);
  return live.roadmaps.length ? live : null;
}

export interface FocusPlanInput {
  id?: string;
  name?: string;
  roadmaps: FocusRoadmap[];
  topicsPerDay: number;
  startDate?: string | null;
  endDate?: string | null;
}

/** Create a new plan (becomes active) or update an existing one by id. */
export function upsertFocusPlan(input: FocusPlanInput): FocusPlan {
  const roadmapsJson = JSON.stringify(
    input.roadmaps.map((r) => ({ id: r.id, weight: Math.max(1, Math.round(r.weight || 1)) })),
  );
  const perDay = Math.max(1, Math.min(20, Math.round(input.topicsPerDay)));
  const name = (input.name ?? '').trim();
  const start = input.startDate || null;
  const end = input.endDate || null;
  const ts = nowIso();

  if (input.id) {
    const existing = row<FocusPlanRow>(
      db.prepare('SELECT * FROM focus_plans WHERE id = ?').get(input.id),
    );
    if (existing) {
      db.prepare(
        `UPDATE focus_plans
            SET name = ?, roadmap_ids = ?, topics_per_day = ?, start_date = ?, end_date = ?, updated_at = ?
          WHERE id = ?`,
      ).run(name, roadmapsJson, perDay, start, end, ts, input.id);
      return getFocusPlan(input.id)!;
    }
  }

  const id = newId('fp');
  // A brand-new plan becomes the active one.
  db.prepare('UPDATE focus_plans SET active = 0, updated_at = ? WHERE active = 1').run(ts);
  db.prepare(
    `INSERT INTO focus_plans (id, name, roadmap_ids, topics_per_day, start_date, end_date, active, created_at, updated_at)
     VALUES (?,?,?,?,?,?,1,?,?)`,
  ).run(id, name, roadmapsJson, perDay, start, end, ts, ts);
  return getFocusPlan(id)!;
}

export function getFocusPlan(id: string): FocusPlan | null {
  const p = parsePlan(row<FocusPlanRow>(db.prepare('SELECT * FROM focus_plans WHERE id = ?').get(id)));
  return p ? withLiveRoadmaps(p) : null;
}

/** Make one plan active and all others inactive. */
export function setActiveFocusPlan(id: string): void {
  const ts = nowIso();
  db.prepare('UPDATE focus_plans SET active = 0, updated_at = ? WHERE active = 1').run(ts);
  db.prepare('UPDATE focus_plans SET active = 1, updated_at = ? WHERE id = ?').run(ts, id);
}

/** Delete a plan. If it was active, the next most-recent plan takes over. */
export function deleteFocusPlan(id: string): void {
  const wasActive = row<{ active: number }>(
    db.prepare('SELECT active FROM focus_plans WHERE id = ?').get(id),
  )?.active;
  db.prepare('DELETE FROM focus_plans WHERE id = ?').run(id);
  if (wasActive === 1) {
    const next = row<{ id: string }>(
      db.prepare('SELECT id FROM focus_plans ORDER BY updated_at DESC LIMIT 1').get(),
    );
    if (next) setActiveFocusPlan(next.id);
  }
}

function placeholders(n: number): string {
  return Array(n).fill('?').join(',');
}

/** Due-card count across several roadmaps (for the focus period's review nudge). */
export function dueCountForRoadmaps(roadmapIds: string[]): number {
  if (roadmapIds.length === 0) return 0;
  const r = row<{ n: number }>(
    db
      .prepare(
        `SELECT COUNT(*) AS n
           FROM reviews v
           JOIN cards c  ON c.id = v.card_id
           JOIN topics t ON t.id = c.topic_id
          WHERE v.due_at IS NOT NULL AND v.due_at <= ?
            AND t.roadmap_id IN (${placeholders(roadmapIds.length)})`,
      )
      .get(nowIso(), ...roadmapIds),
  );
  return r?.n ?? 0;
}

/** Due cards across several roadmaps, for a focus-scoped review session. */
export function getDueCardsForRoadmaps(roadmapIds: string[], limit = 40): DueCard[] {
  if (roadmapIds.length === 0) return [];
  const found = rows<Card & { topic_title: string; roadmap_title: string }>(
    db
      .prepare(
        `SELECT c.*, t.title AS topic_title, r.title AS roadmap_title
           FROM reviews v
           JOIN cards c    ON c.id = v.card_id
           JOIN topics t   ON t.id = c.topic_id
           JOIN roadmaps r ON r.id = t.roadmap_id
          WHERE v.due_at IS NOT NULL AND v.due_at <= ?
            AND t.roadmap_id IN (${placeholders(roadmapIds.length)})
          ORDER BY v.due_at
          LIMIT ?`,
      )
      .all(nowIso(), ...roadmapIds, limit),
  );
  return found.map((r) => ({
    ...r,
    choices: r.choices_json ? (JSON.parse(r.choices_json) as string[]) : null,
    answerIdxs: parseAnswerIdxs(r),
  }));
}

/**
 * Every card in a set of roadmaps, ignoring the review schedule — for a
 * "practice" session when nothing is formally due but you want to drill anyway.
 */
export function getPracticeCards(roadmapIds: string[], limit = 60): DueCard[] {
  if (roadmapIds.length === 0) return [];
  const found = rows<Card & { topic_title: string; roadmap_title: string }>(
    db
      .prepare(
        `SELECT c.*, t.title AS topic_title, r.title AS roadmap_title
           FROM cards c
           JOIN topics t   ON t.id = c.topic_id
           JOIN roadmaps r ON r.id = t.roadmap_id
          WHERE t.roadmap_id IN (${placeholders(roadmapIds.length)})
          ORDER BY RANDOM()
          LIMIT ?`,
      )
      .all(...roadmapIds, limit),
  );
  return found.map((r) => ({
    ...r,
    choices: r.choices_json ? (JSON.parse(r.choices_json) as string[]) : null,
    answerIdxs: parseAnswerIdxs(r),
  }));
}

/** Total cards in a set of roadmaps (whether due or not). */
export function cardCountForRoadmaps(roadmapIds: string[]): number {
  if (roadmapIds.length === 0) return 0;
  return (
    row<{ n: number }>(
      db
        .prepare(
          `SELECT COUNT(*) AS n FROM cards c JOIN topics t ON t.id = c.topic_id
            WHERE t.roadmap_id IN (${placeholders(roadmapIds.length)})`,
        )
        .get(...roadmapIds),
    )?.n ?? 0
  );
}

export interface FocusTopic {
  topicId: string;
  title: string;
  blurb: string;
  roadmapId: string;
  roadmapTitle: string;
  phaseTitle: string;
  status: TopicStatus;
  ready: boolean; // has usable content (resources or a lesson)
  hasLesson: boolean;
}

export type FocusPeriodStatus = 'none' | 'upcoming' | 'active' | 'ended';

export interface FocusToday {
  plan: {
    id: string;
    name: string;
    topicsPerDay: number;
    startDate: string | null;
    endDate: string | null;
    roadmaps: { id: string; title: string; weight: number }[];
  } | null;
  periodStatus: FocusPeriodStatus;
  daysLeft: number | null;
  target: number;
  doneToday: number;
  remaining: number;
  todayTopics: FocusTopic[];
  completedToday: FocusTopic[];
  dueCards: number;
  overallDone: number;
  overallTotal: number;
}

interface FocusTopicRow {
  id: string;
  title: string;
  blurb: string;
  topic_idx: number;
  roadmap_id: string;
  roadmap_title: string;
  phase_idx: number;
  phase_title: string;
  enrich_status: string;
  status: TopicStatus;
  completed_at: string | null;
  has_lesson: number;
  resource_count: number;
}

const EMPTY_FOCUS: FocusToday = {
  plan: null,
  periodStatus: 'none',
  daysLeft: null,
  target: 0,
  doneToday: 0,
  remaining: 0,
  todayTopics: [],
  completedToday: [],
  dueCards: 0,
  overallDone: 0,
  overallTotal: 0,
};

function daysBetween(fromYmd: string, toYmd: string): number {
  const a = Date.parse(`${fromYmd}T00:00:00Z`);
  const b = Date.parse(`${toYmd}T00:00:00Z`);
  return Math.round((b - a) / 86_400_000);
}

/** Split `target` across roadmaps by weight, capped by what each still has to
 *  learn, filling any shortfall from the others so a full day is always proposed
 *  when topics remain. Returns topics in plan (reading) order. */
function allocateByWeight(
  target: number,
  roadmaps: FocusRoadmap[],
  upcomingByRoadmap: Map<string, FocusTopic[]>,
): FocusTopic[] {
  const avail = new Map(roadmaps.map((r) => [r.id, (upcomingByRoadmap.get(r.id) ?? []).length]));
  const totalAvail = [...avail.values()].reduce((s, n) => s + n, 0);
  const N = Math.min(target, totalAvail);
  if (N === 0) return [];

  const active = roadmaps.filter((r) => (avail.get(r.id) ?? 0) > 0);
  const totalWeight = active.reduce((s, r) => s + Math.max(1, r.weight), 0);
  const alloc = new Map<string, number>(active.map((r) => [r.id, 0]));

  // Floor of the ideal share, capped by availability.
  const ideals = active.map((r) => {
    const ideal = (N * Math.max(1, r.weight)) / totalWeight;
    alloc.set(r.id, Math.min(avail.get(r.id)!, Math.floor(ideal)));
    return { id: r.id, frac: ideal - Math.floor(ideal) };
  });

  // Hand out the remainder by largest fractional part, respecting availability.
  ideals.sort((a, b) => b.frac - a.frac);
  let assigned = [...alloc.values()].reduce((s, n) => s + n, 0);
  while (assigned < N) {
    let progressed = false;
    for (const { id } of ideals) {
      if (assigned >= N) break;
      if (alloc.get(id)! < avail.get(id)!) {
        alloc.set(id, alloc.get(id)! + 1);
        assigned++;
        progressed = true;
      }
    }
    if (!progressed) break;
  }

  const out: FocusTopic[] = [];
  for (const r of roadmaps) {
    out.push(...(upcomingByRoadmap.get(r.id) ?? []).slice(0, alloc.get(r.id) ?? 0));
  }
  return out;
}

/**
 * The day's focus: today's quota of topics (split across the plan's roadmaps by
 * weight, in reading order), what's done today, the period status, and how many
 * review cards are due within the plan's scope.
 */
export function getFocusToday(): FocusToday {
  const plan = getActiveFocusPlan();
  if (!plan) return EMPTY_FOCUS;

  const ids = plan.roadmaps.map((r) => r.id);
  const all = rows<FocusTopicRow>(
    db
      .prepare(
        `SELECT t.id, t.title, t.blurb, t.idx AS topic_idx, t.roadmap_id, t.enrich_status,
                r.title AS roadmap_title, ph.idx AS phase_idx, ph.title AS phase_title,
                COALESCE(p.status, 'todo') AS status, p.completed_at,
                (SELECT COUNT(*) FROM lessons l WHERE l.topic_id = t.id AND l.status = 'done') AS has_lesson,
                (SELECT COUNT(*) FROM resources rs WHERE rs.topic_id = t.id) AS resource_count
           FROM topics t
           JOIN phases ph  ON ph.id = t.phase_id
           JOIN roadmaps r ON r.id = t.roadmap_id
           LEFT JOIN progress p ON p.topic_id = t.id
          WHERE t.roadmap_id IN (${placeholders(ids.length)})`,
      )
      .all(...ids),
  );

  const rank = new Map(ids.map((id, i) => [id, i]));
  all.sort(
    (a, b) =>
      (rank.get(a.roadmap_id)! - rank.get(b.roadmap_id)!) ||
      (a.phase_idx - b.phase_idx) ||
      (a.topic_idx - b.topic_idx),
  );

  const today = nowIso().slice(0, 10);
  const toTopic = (r: FocusTopicRow): FocusTopic => ({
    topicId: r.id,
    title: r.title,
    blurb: r.blurb,
    roadmapId: r.roadmap_id,
    roadmapTitle: r.roadmap_title,
    phaseTitle: r.phase_title,
    status: r.status,
    // A topic is ready to study once it has real content, not only when its
    // enrich job is marked done — jobs can be re-queued to 'pending' after the
    // resources already exist (e.g. when research pauses at the usage ceiling).
    ready: r.enrich_status === 'done' || r.resource_count > 0 || r.has_lesson > 0,
    hasLesson: r.has_lesson > 0,
  });

  const isDone = (s: TopicStatus) => s === 'done' || s === 'skip';
  const overallTotal = all.length;
  const overallDone = all.filter((r) => isDone(r.status)).length;
  const completedToday = all
    .filter((r) => r.status === 'done' && (r.completed_at ?? '').slice(0, 10) === today)
    .map(toTopic);

  // Upcoming topics grouped per roadmap, each already in reading order.
  const upcomingByRoadmap = new Map<string, FocusTopic[]>();
  for (const r of all) {
    if (isDone(r.status)) continue;
    const arr = upcomingByRoadmap.get(r.roadmap_id) ?? [];
    arr.push(toTopic(r));
    upcomingByRoadmap.set(r.roadmap_id, arr);
  }

  // Period status.
  let periodStatus: FocusPeriodStatus = 'active';
  let daysLeft: number | null = null;
  if (plan.startDate && today < plan.startDate) periodStatus = 'upcoming';
  else if (plan.endDate && today > plan.endDate) periodStatus = 'ended';
  else if (!plan.startDate && !plan.endDate) periodStatus = 'none';
  if (plan.endDate && periodStatus !== 'ended') daysLeft = Math.max(0, daysBetween(today, plan.endDate));

  const target = plan.topicsPerDay;
  const withinPeriod = periodStatus === 'active' || periodStatus === 'none';
  const todayTopics = withinPeriod
    ? allocateByWeight(target, plan.roadmaps, upcomingByRoadmap)
    : [];

  return {
    plan: {
      id: plan.id,
      name: plan.name,
      topicsPerDay: target,
      startDate: plan.startDate,
      endDate: plan.endDate,
      roadmaps: plan.roadmaps.map((r) => ({
        id: r.id,
        title: all.find((t) => t.roadmap_id === r.id)?.roadmap_title ?? 'Roadmap',
        weight: r.weight,
      })),
    },
    periodStatus,
    daysLeft,
    target,
    doneToday: completedToday.length,
    remaining: withinPeriod ? Math.max(0, target - completedToday.length) : 0,
    todayTopics,
    completedToday,
    dueCards: dueCountForRoadmaps(ids),
    overallDone,
    overallTotal,
  };
}

export interface FocusPlanSummary {
  id: string;
  name: string;
  active: boolean;
  topicsPerDay: number;
  startDate: string | null;
  endDate: string | null;
  roadmaps: { id: string; title: string; weight: number }[];
  overallDone: number;
  overallTotal: number;
}

/** All plans with a title + progress, for the plan switcher. */
export function listFocusPlanSummaries(): FocusPlanSummary[] {
  const titles = new Map(
    rows<{ id: string; title: string }>(db.prepare('SELECT id, title FROM roadmaps').all()).map(
      (r) => [r.id, r.title],
    ),
  );
  return listFocusPlans().map((p) => {
    const ids = p.roadmaps.map((r) => r.id);
    const counts = ids.length
      ? row<{ total: number; done: number }>(
          db
            .prepare(
              `SELECT COUNT(*) AS total,
                      SUM(CASE WHEN COALESCE(pr.status,'todo') IN ('done','skip') THEN 1 ELSE 0 END) AS done
                 FROM topics t LEFT JOIN progress pr ON pr.topic_id = t.id
                WHERE t.roadmap_id IN (${placeholders(ids.length)})`,
            )
            .get(...ids),
        )
      : { total: 0, done: 0 };
    return {
      id: p.id,
      name: p.name,
      active: p.active,
      topicsPerDay: p.topicsPerDay,
      startDate: p.startDate,
      endDate: p.endDate,
      roadmaps: p.roadmaps.map((r) => ({ id: r.id, title: titles.get(r.id) ?? 'Roadmap', weight: r.weight })),
      overallDone: counts?.done ?? 0,
      overallTotal: counts?.total ?? 0,
    };
  });
}

/* ------------------------------------------------------------------ projects */

export interface ProjectRow {
  id: string;
  roadmap_id: string;
  phase_id: string;
  title: string;
  pitch: string;
  brief_md: string;
  est_hours: number | null;
  stretch: string;
  gen_status: EnrichStatus;
  gen_error: string | null;
}

export interface ProjectTaskRow {
  id: string;
  project_id: string;
  idx: number;
  text: string;
  hint: string;
  done: number;
  done_at: string | null;
}

export interface ProjectWithTasks extends ProjectRow {
  tasks: ProjectTaskRow[];
}

export function getRoadmapProjects(roadmapId: string): ProjectWithTasks[] {
  const projects = rows<ProjectRow>(
    db.prepare('SELECT * FROM projects WHERE roadmap_id = ?').all(roadmapId),
  );
  if (projects.length === 0) return [];

  const tasks = rows<ProjectTaskRow>(
    db
      .prepare(
        `SELECT pt.* FROM project_tasks pt
           JOIN projects p ON p.id = pt.project_id
          WHERE p.roadmap_id = ?
          ORDER BY pt.idx`,
      )
      .all(roadmapId),
  );

  const byProject = new Map<string, ProjectTaskRow[]>();
  for (const t of tasks) {
    const list = byProject.get(t.project_id) ?? [];
    list.push(t);
    byProject.set(t.project_id, list);
  }
  return projects.map((p) => ({ ...p, tasks: byProject.get(p.id) ?? [] }));
}

export function getProjectByPhase(phaseId: string): ProjectRow | null {
  return row<ProjectRow>(db.prepare('SELECT * FROM projects WHERE phase_id = ?').get(phaseId));
}

export function setProjectTaskDone(taskId: string, done: boolean): boolean {
  const res = db
    .prepare('UPDATE project_tasks SET done = ?, done_at = ? WHERE id = ?')
    .run(done ? 1 : 0, done ? nowIso() : null, taskId);
  return res.changes > 0;
}

export interface ProjectInput {
  title: string;
  pitch: string;
  brief_md: string;
  est_hours: number | null;
  stretch: string;
  tasks: { text: string; hint: string }[];
}

/** Replaces a phase's project, preserving nothing — regeneration starts clean. */
export function saveProject(phaseId: string, roadmapId: string, data: ProjectInput): void {
  db.exec('BEGIN');
  try {
    db.prepare('DELETE FROM projects WHERE phase_id = ?').run(phaseId);

    const id = newId('pj');
    db.prepare(
      `INSERT INTO projects
         (id, roadmap_id, phase_id, title, pitch, brief_md, est_hours, stretch, gen_status, created_at)
       VALUES (?,?,?,?,?,?,?,?,'done',?)`,
    ).run(
      id,
      roadmapId,
      phaseId,
      data.title,
      data.pitch,
      data.brief_md,
      data.est_hours,
      data.stretch,
      nowIso(),
    );

    const insertTask = db.prepare(
      'INSERT INTO project_tasks (id, project_id, idx, text, hint) VALUES (?,?,?,?,?)',
    );
    data.tasks.forEach((t, i) => insertTask.run(newId('pt'), id, i, t.text, t.hint));

    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export function setProjectStatus(phaseId: string, status: string, error?: string): void {
  const existing = getProjectByPhase(phaseId);
  if (existing) {
    db.prepare('UPDATE projects SET gen_status = ?, gen_error = ? WHERE phase_id = ?').run(
      status,
      error ?? null,
      phaseId,
    );
    return;
  }
  // Placeholder row so the UI can show "designing…" before content exists.
  const phase = row<{ roadmap_id: string; title: string }>(
    db.prepare('SELECT roadmap_id, title FROM phases WHERE id = ?').get(phaseId),
  );
  if (!phase) return;
  db.prepare(
    `INSERT INTO projects (id, roadmap_id, phase_id, title, gen_status, gen_error, created_at)
     VALUES (?,?,?,?,?,?,?)`,
  ).run(newId('pj'), phase.roadmap_id, phaseId, `${phase.title} project`, status, error ?? null, nowIso());
}

export interface ProjectJobContext {
  roadmap_id: string;
  roadmap_title: string;
  roadmap_summary: string;
  phase_title: string;
  phase_summary: string;
  phase_idx: number;
}

export function getProjectContext(phaseId: string): ProjectJobContext | null {
  return row<ProjectJobContext>(
    db
      .prepare(
        `SELECT r.id AS roadmap_id, r.title AS roadmap_title, r.summary AS roadmap_summary,
                ph.title AS phase_title, ph.summary AS phase_summary, ph.idx AS phase_idx
           FROM phases ph JOIN roadmaps r ON r.id = ph.roadmap_id
          WHERE ph.id = ?`,
      )
      .get(phaseId),
  );
}

export function getPhaseTopics(phaseId: string): { title: string; blurb: string }[] {
  return rows<{ title: string; blurb: string }>(
    db.prepare('SELECT title, blurb FROM topics WHERE phase_id = ? ORDER BY idx').all(phaseId),
  );
}

export function getEarlierPhaseTitles(roadmapId: string, beforeIdx: number): string[] {
  return rows<{ title: string }>(
    db
      .prepare('SELECT title FROM phases WHERE roadmap_id = ? AND idx < ? ORDER BY idx')
      .all(roadmapId, beforeIdx),
  ).map((p) => p.title);
}

/**
 * Queues a project job for every phase that lacks one.
 *
 * `sort_key` places each project immediately after its phase's last topic, so
 * the worker reaches it at the end of that section instead of after the whole
 * roadmap. Returns how many were queued.
 */
export function enqueueMissingProjects(roadmapId?: string): number {
  const phases = rows<{ id: string; roadmap_id: string; max_idx: number | null }>(
    db
      .prepare(
        `SELECT ph.id, ph.roadmap_id, (SELECT MAX(t.idx) FROM topics t WHERE t.phase_id = ph.id) AS max_idx
           FROM phases ph
          WHERE (? IS NULL OR ph.roadmap_id = ?)
            AND NOT EXISTS (SELECT 1 FROM projects p WHERE p.phase_id = ph.id AND p.gen_status = 'done')
            AND NOT EXISTS (SELECT 1 FROM jobs j WHERE j.target_id = ph.id AND j.kind = 'project'
                                                   AND j.status IN ('queued','running'))`,
      )
      .all(roadmapId ?? null, roadmapId ?? null),
  );

  const ts = nowIso();
  const insert = db.prepare(
    `INSERT INTO jobs (id, kind, target_id, status, sort_key, created_at, updated_at)
     VALUES (?,'project',?, 'queued', ?, ?, ?)`,
  );
  for (const ph of phases) {
    db.prepare("DELETE FROM jobs WHERE target_id = ? AND kind = 'project' AND status IN ('done','failed')").run(
      ph.id,
    );
    insert.run(newId('job'), ph.id, (ph.max_idx ?? 0) + 0.5, ts, ts);
    setProjectStatus(ph.id, 'pending');
  }
  return phases.length;
}

/* ------------------------------------------------------------------ snapshot */

export interface NextUpRow {
  topic_id: string;
  topic_title: string;
  phase_title: string;
  roadmap_id: string;
  roadmap_title: string;
  enriched: number;
}

/**
 * The single topic to suggest next: the earliest not-yet-finished topic in the
 * roadmap you have made most progress on. Prefers a topic whose research has
 * finished, so the suggestion is actually actionable.
 */
export function nextUp(): NextUpRow | null {
  return row<NextUpRow>(
    db
      .prepare(
        `SELECT t.id            AS topic_id,
                t.title         AS topic_title,
                ph.title        AS phase_title,
                r.id            AS roadmap_id,
                r.title         AS roadmap_title,
                CASE WHEN t.enrich_status = 'done' THEN 1 ELSE 0 END AS enriched
           FROM topics t
           JOIN phases ph  ON ph.id = t.phase_id
           JOIN roadmaps r ON r.id  = t.roadmap_id
           LEFT JOIN progress p ON p.topic_id = t.id
          WHERE COALESCE(p.status, 'todo') IN ('todo', 'learning')
          ORDER BY (SELECT COUNT(*) FROM topics t2
                      JOIN progress p2 ON p2.topic_id = t2.id
                     WHERE t2.roadmap_id = r.id AND p2.status = 'done') DESC,
                   enriched DESC,
                   ph.idx, t.idx
          LIMIT 1`,
      )
      .get(),
  );
}

/* ---------------------------------------------------------------------- jobs */

export interface JobRow {
  id: string;
  kind: string;
  target_id: string;
  status: string;
  attempts: number;
  error: string | null;
}

/**
 * Claims the next job in reading order: oldest roadmap first, then straight down
 * its topic list (phase order, then topic order within the phase).
 *
 * Ordering by the job's own `created_at` is not enough — every job in a roadmap
 * is inserted in one transaction and so shares a timestamp, leaving the order
 * up to SQLite. Joining through to the topic makes "top of the list, downward"
 * explicit, so research finishes the topics you'll reach first.
 */
export function claimNextJob(): JobRow | null {
  // `sort_key` is the topic's index, or (last topic index + 0.5) for a phase's
  // project — so one ordering covers both kinds and a project is reached at the
  // end of its own section rather than after the whole roadmap.
  const job = row<JobRow>(
    db
      .prepare(
        `SELECT j.*, COALESCE(rt.created_at, rp.created_at) AS rm_created
           FROM jobs j
           LEFT JOIN topics t   ON t.id = j.target_id AND j.kind = 'enrich'
           LEFT JOIN roadmaps rt ON rt.id = t.roadmap_id
           LEFT JOIN phases ph  ON ph.id = j.target_id AND j.kind = 'project'
           LEFT JOIN roadmaps rp ON rp.id = ph.roadmap_id
          WHERE j.status = 'queued'
          ORDER BY rm_created, j.sort_key, j.created_at
          LIMIT 1`,
      )
      .get(),
  );
  if (!job) return null;

  const changed = db
    .prepare(
      "UPDATE jobs SET status='running', attempts=attempts+1, updated_at=? WHERE id=? AND status='queued'",
    )
    .run(nowIso(), job.id);
  if (changed.changes === 0) return null; // lost the race to another worker tick

  db.prepare("UPDATE topics SET enrich_status='running' WHERE id=?").run(job.target_id);
  return job;
}

/**
 * Puts a claimed job back on the queue and refunds the attempt. Used when the
 * failure was environmental (an account-wide usage limit) rather than anything
 * to do with this job, so it isn't penalised toward the retry cap.
 */
export function releaseJob(id: string): void {
  db.prepare(
    "UPDATE jobs SET status='queued', attempts=MAX(0, attempts-1), error=NULL, updated_at=? WHERE id=?",
  ).run(nowIso(), id);
}

export function finishJob(id: string, status: 'done' | 'failed' | 'queued', error?: string): void {
  db.prepare('UPDATE jobs SET status=?, error=?, updated_at=? WHERE id=?').run(
    status,
    error ?? null,
    nowIso(),
    id,
  );
}

export function countQueued(): number {
  const r = row<{ n: number }>(
    db.prepare("SELECT COUNT(*) AS n FROM jobs WHERE status='queued'").get(),
  );
  return r?.n ?? 0;
}

export function enqueueEnrich(topicId: string): void {
  const ts = nowIso();
  // Drop this topic's previous terminal enrich job so a manual re-run isn't
  // blocked by history. Scoped to kind='enrich' so it can't clobber a cards,
  // lesson, or qa job for the same topic.
  db.prepare("DELETE FROM jobs WHERE target_id = ? AND kind = 'enrich' AND status IN ('done','failed')").run(topicId);
  const existing = db
    .prepare("SELECT id FROM jobs WHERE target_id = ? AND kind = 'enrich' AND status IN ('queued','running')")
    .get(topicId);
  if (existing) return;

  const t = row<{ idx: number }>(db.prepare('SELECT idx FROM topics WHERE id = ?').get(topicId));
  db.prepare(
    'INSERT INTO jobs (id, kind, target_id, status, sort_key, created_at, updated_at) VALUES (?,?,?,?,?,?,?)',
  ).run(newId('job'), 'enrich', topicId, 'queued', t?.idx ?? 0, ts, ts);
  db.prepare("UPDATE topics SET enrich_status='pending', enrich_error=NULL WHERE id=?").run(topicId);
}

/** Re-queues jobs that were mid-flight when the process died. */
export function requeueStaleJobs(): void {
  db.prepare("UPDATE jobs SET status='queued', updated_at=? WHERE status='running'").run(nowIso());
  db.prepare("UPDATE topics SET enrich_status='pending' WHERE enrich_status='running'").run();
  db.prepare("UPDATE projects SET gen_status='pending' WHERE gen_status='running'").run();
  db.prepare("UPDATE lessons SET status='pending' WHERE status='running'").run();
  db.prepare("UPDATE qa SET status='pending' WHERE status='running'").run();
}

/* -------------------------------------------------------------------- kv */

export function kvGet(key: string): string | null {
  return row<{ value: string }>(db.prepare('SELECT value FROM kv WHERE key = ?').get(key))?.value ?? null;
}

export function kvSet(key: string, value: string): void {
  db.prepare(
    `INSERT INTO kv (key, value, updated_at) VALUES (?,?,?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
  ).run(key, value, nowIso());
}

/* ----------------------------------------------------------------- lessons */

export interface LessonRow {
  id: string;
  topic_id: string;
  content_md: string;
  status: EnrichStatus;
  error: string | null;
  model: string;
  diagrams: number;
  words: number;
  created_at: string;
  updated_at: string;
}

export function getLesson(topicId: string): LessonRow | null {
  return row<LessonRow>(db.prepare('SELECT * FROM lessons WHERE topic_id = ?').get(topicId));
}

/** Lesson state for every topic in a roadmap, for list ordering and badges. */
export function getRoadmapLessonStates(
  roadmapId: string,
): { topic_id: string; status: string; diagrams: number; words: number }[] {
  return rows<{ topic_id: string; status: string; diagrams: number; words: number }>(
    db
      .prepare(
        `SELECT l.topic_id, l.status, l.diagrams, l.words
           FROM lessons l JOIN topics t ON t.id = l.topic_id
          WHERE t.roadmap_id = ?`,
      )
      .all(roadmapId),
  );
}

export function setLessonStatus(topicId: string, status: string, error?: string): void {
  const ts = nowIso();
  const existing = getLesson(topicId);
  if (existing) {
    db.prepare('UPDATE lessons SET status = ?, error = ?, updated_at = ? WHERE topic_id = ?').run(
      status,
      error ?? null,
      ts,
      topicId,
    );
    return;
  }
  db.prepare(
    `INSERT INTO lessons (id, topic_id, status, error, created_at, updated_at)
     VALUES (?,?,?,?,?,?)`,
  ).run(newId('ls'), topicId, status, error ?? null, ts, ts);
}

/**
 * Stores a generated lesson. The short auto-generated guide is cleared at the
 * same time: the lesson supersedes it, and showing both would just be the same
 * material twice at different depths.
 */
export function saveLesson(
  topicId: string,
  content: string,
  model: string,
  diagrams: number,
  words: number,
): void {
  const ts = nowIso();
  db.exec('BEGIN');
  try {
    db.prepare('DELETE FROM lessons WHERE topic_id = ?').run(topicId);
    db.prepare(
      `INSERT INTO lessons (id, topic_id, content_md, status, model, diagrams, words, created_at, updated_at)
       VALUES (?,?,?,'done',?,?,?,?,?)`,
    ).run(newId('ls'), topicId, content, model, diagrams, words, ts, ts);
    db.prepare("UPDATE topics SET guide_md = NULL WHERE id = ?").run(topicId);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

/**
 * Queues a lesson. `sort_key` is negative so it jumps ahead of all background
 * research — this is an explicit user request, not a background chore.
 */
export function enqueueLesson(topicId: string): void {
  const ts = nowIso();
  db.prepare("DELETE FROM jobs WHERE target_id = ? AND kind = 'lesson' AND status IN ('done','failed')").run(
    topicId,
  );
  const existing = db
    .prepare("SELECT id FROM jobs WHERE target_id = ? AND kind = 'lesson' AND status IN ('queued','running')")
    .get(topicId);
  if (existing) return;

  db.prepare(
    'INSERT INTO jobs (id, kind, target_id, status, sort_key, created_at, updated_at) VALUES (?,?,?,?,?,?,?)',
  ).run(newId('job'), 'lesson', topicId, 'queued', -1, ts, ts);
  setLessonStatus(topicId, 'pending');
}

export interface LessonContextRow {
  topic_title: string;
  blurb: string;
  phase_title: string;
  roadmap_title: string;
  roadmap_id: string;
  idx: number;
}

export function getLessonContext(topicId: string): LessonContextRow | null {
  return row<LessonContextRow>(
    db
      .prepare(
        `SELECT t.title AS topic_title, t.blurb, t.idx,
                ph.title AS phase_title, r.title AS roadmap_title, r.id AS roadmap_id
           FROM topics t
           JOIN phases ph  ON ph.id = t.phase_id
           JOIN roadmaps r ON r.id = t.roadmap_id
          WHERE t.id = ?`,
      )
      .get(topicId),
  );
}

/** Topic titles immediately before/after this one, to frame the lesson. */
export function getNeighbourTopics(roadmapId: string, idx: number): {
  earlier: string[];
  later: string[];
} {
  const earlier = rows<{ title: string }>(
    db
      .prepare('SELECT title FROM topics WHERE roadmap_id = ? AND idx < ? ORDER BY idx DESC LIMIT 5')
      .all(roadmapId, idx),
  )
    .map((t) => t.title)
    .reverse();
  const later = rows<{ title: string }>(
    db
      .prepare('SELECT title FROM topics WHERE roadmap_id = ? AND idx > ? ORDER BY idx LIMIT 3')
      .all(roadmapId, idx),
  ).map((t) => t.title);
  return { earlier, later };
}

/* -------------------------------------------------------- per-roadmap review */

export function dueCountsByRoadmap(): Record<string, number> {
  const out: Record<string, number> = {};
  for (const r of rows<{ roadmap_id: string; n: number }>(
    db
      .prepare(
        `SELECT t.roadmap_id, COUNT(*) AS n
           FROM reviews v
           JOIN cards c  ON c.id = v.card_id
           JOIN topics t ON t.id = c.topic_id
          WHERE v.due_at IS NOT NULL AND v.due_at <= ?
          GROUP BY t.roadmap_id`,
      )
      .all(nowIso()),
  )) {
    out[r.roadmap_id] = r.n;
  }
  return out;
}

/** Due cards limited to one roadmap, for a per-roadmap review session. */
export function getDueCardsForRoadmap(roadmapId: string, limit = 40): DueCard[] {
  const found = rows<Card & { topic_title: string; roadmap_title: string }>(
    db
      .prepare(
        `SELECT c.*, t.title AS topic_title, r.title AS roadmap_title
           FROM reviews v
           JOIN cards c    ON c.id = v.card_id
           JOIN topics t   ON t.id = c.topic_id
           JOIN roadmaps r ON r.id = t.roadmap_id
          WHERE v.due_at IS NOT NULL AND v.due_at <= ? AND t.roadmap_id = ?
          ORDER BY v.due_at
          LIMIT ?`,
      )
      .all(nowIso(), roadmapId, limit),
  );
  return found.map((r) => ({
    ...r,
    choices: r.choices_json ? (JSON.parse(r.choices_json) as string[]) : null,
    answerIdxs: parseAnswerIdxs(r),
  }));
}

/* ------------------------------------------------------------- review cards */

export interface CardsInput {
  cards: {
    kind: string;
    context: string;
    question: string;
    choices: string[];
    answer_idxs: number[];
    answer: string;
    why: string;
  }[];
}

/**
 * Replaces a topic's review cards.
 *
 * Scheduling for the old cards goes with them — they're deleted, and `reviews`
 * cascades. That's the intended trade when regenerating: better questions are
 * worth more than the SM-2 history of questions that weren't testing anything.
 * New cards start due if the topic is already marked done.
 */
export function saveCards(topicId: string, data: CardsInput): void {
  const wasDone = getTopicStatus(topicId) === 'done';
  const ts = nowIso();

  db.exec('BEGIN');
  try {
    db.prepare('DELETE FROM cards WHERE topic_id = ?').run(topicId);

    const insertCard = db.prepare(
      `INSERT INTO cards (id, topic_id, kind, context, why, front, back, choices_json, answer_idx, answer_idxs, explanation)
       VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
    );
    const insertReview = db.prepare('INSERT INTO reviews (card_id, due_at) VALUES (?,?)');

    for (const c of data.cards) {
      const id = newId('cd');
      const idxs = c.choices.length ? c.answer_idxs : [];
      insertCard.run(
        id,
        topicId,
        c.kind,
        c.context,
        c.why,
        c.question,
        c.answer,
        c.choices.length ? JSON.stringify(c.choices) : null,
        // answer_idx keeps the first correct index for back-compat readers.
        idxs.length ? idxs[0] : null,
        idxs.length ? JSON.stringify(idxs) : null,
        c.answer,
      );
      insertReview.run(id, wasDone ? ts : null);
    }

    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export interface CardsJobContext {
  topic_title: string;
  blurb: string;
  phase_title: string;
  roadmap_title: string;
  guide_md: string | null;
}

export function getCardsContext(topicId: string): CardsJobContext | null {
  return row<CardsJobContext>(
    db
      .prepare(
        `SELECT t.title AS topic_title, t.blurb, t.guide_md,
                ph.title AS phase_title, r.title AS roadmap_title
           FROM topics t
           JOIN phases ph  ON ph.id = t.phase_id
           JOIN roadmaps r ON r.id = t.roadmap_id
          WHERE t.id = ?`,
      )
      .get(topicId),
  );
}

/** The lesson body, when one exists — better card material than the short guide. */
export function getLessonMaterial(topicId: string): string | null {
  return (
    row<{ content_md: string }>(
      db.prepare("SELECT content_md FROM lessons WHERE topic_id = ? AND status = 'done'").get(topicId),
    )?.content_md ?? null
  );
}

/**
 * Queues card regeneration. Runs just ahead of background research but behind
 * lessons, since the user usually isn't staring at it.
 */
export function enqueueCards(topicId: string): void {
  const ts = nowIso();
  db.prepare("DELETE FROM jobs WHERE target_id = ? AND kind = 'cards' AND status IN ('done','failed')").run(
    topicId,
  );
  const existing = db
    .prepare("SELECT id FROM jobs WHERE target_id = ? AND kind = 'cards' AND status IN ('queued','running')")
    .get(topicId);
  if (existing) return;

  db.prepare(
    'INSERT INTO jobs (id, kind, target_id, status, sort_key, created_at, updated_at) VALUES (?,?,?,?,?,?,?)',
  ).run(newId('job'), 'cards', topicId, 'queued', -0.5, ts, ts);
}

/** Queues card regeneration for every enriched topic in a roadmap. */
export function enqueueCardsForRoadmap(roadmapId: string): number {
  const topics = rows<{ id: string }>(
    db
      .prepare("SELECT id FROM topics WHERE roadmap_id = ? AND enrich_status = 'done' ORDER BY idx")
      .all(roadmapId),
  );
  for (const t of topics) enqueueCards(t.id);
  return topics.length;
}

/** Regenerate review cards for every researched topic across all roadmaps. */
export function enqueueCardsForAllRoadmaps(): number {
  const topics = rows<{ id: string }>(
    db.prepare("SELECT id FROM topics WHERE enrich_status = 'done' ORDER BY roadmap_id, idx").all(),
  );
  for (const t of topics) enqueueCards(t.id);
  return topics.length;
}

/** Delete all review cards (and their scheduling) in a roadmap. */
export function deleteCardsForRoadmap(roadmapId: string): number {
  return Number(
    db
      .prepare('DELETE FROM cards WHERE topic_id IN (SELECT id FROM topics WHERE roadmap_id = ?)')
      .run(roadmapId).changes,
  );
}

/** Delete all review cards across several roadmaps. */
export function deleteCardsForRoadmaps(roadmapIds: string[]): number {
  if (roadmapIds.length === 0) return 0;
  return Number(
    db
      .prepare(
        `DELETE FROM cards WHERE topic_id IN
         (SELECT id FROM topics WHERE roadmap_id IN (${placeholders(roadmapIds.length)}))`,
      )
      .run(...roadmapIds).changes,
  );
}

/** Delete every review card everywhere. */
export function deleteAllCards(): number {
  return Number(db.prepare('DELETE FROM cards').run().changes);
}

/** Re-queue research for every topic in a roadmap (fresh resources, guide, cards). */
export function enqueueEnrichForRoadmap(roadmapId: string): number {
  const topics = rows<{ id: string }>(
    db.prepare('SELECT id FROM topics WHERE roadmap_id = ? ORDER BY idx').all(roadmapId),
  );
  for (const t of topics) enqueueEnrich(t.id);
  return topics.length;
}

/* --------------------------------------------------------------------- qa */

export interface QARow {
  id: string;
  topic_id: string;
  question: string;
  answer: string;
  status: EnrichStatus;
  error: string | null;
  created_at: string;
  updated_at: string;
}

export function getQAThread(topicId: string): QARow[] {
  return rows<QARow>(
    db.prepare('SELECT * FROM qa WHERE topic_id = ? ORDER BY created_at').all(topicId),
  );
}

/** One completed Q&A turn, for turning it into a saved review card. */
export function getQATurn(qaId: string): QARow | null {
  return row<QARow>(db.prepare('SELECT * FROM qa WHERE id = ?').get(qaId));
}

/**
 * Turn a Q&A exchange into a review card. Unlike generated cards these are due
 * immediately — the user deliberately saved this because it's worth keeping,
 * so it should enter the rotation now rather than waiting on topic completion.
 * Returns the new card id, or null if an identical card already exists.
 */
export function saveCardFromQA(topicId: string, question: string, answer: string): string | null {
  const exists = row<{ id: string }>(
    db.prepare('SELECT id FROM cards WHERE topic_id = ? AND front = ?').get(topicId, question),
  );
  if (exists) return null;

  const id = newId('cd');
  db.exec('BEGIN');
  try {
    db.prepare(
      `INSERT INTO cards (id, topic_id, kind, context, why, front, back, choices_json, answer_idx, explanation)
       VALUES (?,?,?,?,?,?,?,?,?,?)`,
    ).run(id, topicId, 'recall', '', 'Saved from a question you asked.', question, answer, null, null, answer);
    db.prepare('INSERT INTO reviews (card_id, due_at) VALUES (?,?)').run(id, nowIso());
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  return id;
}

/** Prior completed turns, oldest first — the memory fed back to the model. */
export function getQAHistory(topicId: string, beforeId: string): { question: string; answer: string }[] {
  return rows<{ question: string; answer: string }>(
    db
      .prepare(
        `SELECT question, answer FROM qa
          WHERE topic_id = ? AND status = 'done' AND id != ?
          ORDER BY created_at`,
      )
      .all(topicId, beforeId),
  );
}

/** Records a question and queues it. Returns the new row id. */
export function askQuestion(topicId: string, question: string): string {
  const id = newId('qa');
  const ts = nowIso();
  db.prepare(
    'INSERT INTO qa (id, topic_id, question, status, created_at, updated_at) VALUES (?,?,?,?,?,?)',
  ).run(id, topicId, question, 'pending', ts, ts);
  // sort_key -2: even ahead of lessons, because someone is typing and waiting.
  db.prepare(
    'INSERT INTO jobs (id, kind, target_id, status, sort_key, created_at, updated_at) VALUES (?,?,?,?,?,?,?)',
  ).run(newId('job'), 'qa', id, 'queued', -2, ts, ts);
  return id;
}

export function getQA(id: string): QARow | null {
  return row<QARow>(db.prepare('SELECT * FROM qa WHERE id = ?').get(id));
}

export function saveQAAnswer(id: string, answer: string): void {
  db.prepare("UPDATE qa SET answer = ?, status = 'done', error = NULL, updated_at = ? WHERE id = ?").run(
    answer,
    nowIso(),
    id,
  );
}

export function setQAStatus(id: string, status: string, error?: string): void {
  db.prepare('UPDATE qa SET status = ?, error = ?, updated_at = ? WHERE id = ?').run(
    status,
    error ?? null,
    nowIso(),
    id,
  );
}

/** Context for answering: the topic, its lesson-or-guide, and the pending question. */
export interface QAJobContext {
  topic_id: string;
  topic_title: string;
  question: string;
  material: string;
}

export function getQAJobContext(qaId: string): QAJobContext | null {
  const qa = getQA(qaId);
  if (!qa) return null;
  const topic = row<{ title: string; guide_md: string | null }>(
    db.prepare('SELECT title, guide_md FROM topics WHERE id = ?').get(qa.topic_id),
  );
  if (!topic) return null;
  const lesson = getLessonMaterial(qa.topic_id);
  return {
    topic_id: qa.topic_id,
    topic_title: topic.title,
    question: qa.question,
    material: lesson ?? topic.guide_md ?? '',
  };
}

/* ------------------------------------------------------------------- export */

export interface ExportTopic {
  id: string;
  slug: string;
  title: string;
  blurb: string;
  importance: string;
  phase_title: string;
  phase_idx: number;
  status: string;
  guide_md: string | null;
  lesson_md: string | null;
  resources: { kind: string; title: string; url: string; source: string; why: string }[];
  cards: {
    kind: string;
    context: string;
    question: string;
    answer: string;
    choices: string[] | null;
    answer_idx: number | null;
  }[];
}

export interface RoadmapExport {
  id: string;
  title: string;
  summary: string;
  topics: ExportTopic[];
}

/** Assembles an entire roadmap — guides, lessons, resources, cards — for export. */
export function getRoadmapExport(roadmapId: string): RoadmapExport | null {
  const roadmap = row<Roadmap>(db.prepare('SELECT * FROM roadmaps WHERE id = ?').get(roadmapId));
  if (!roadmap) return null;

  const topicRows = rows<{
    id: string;
    slug: string;
    title: string;
    blurb: string;
    importance: string;
    phase_title: string;
    phase_idx: number;
    guide_md: string | null;
    status: string;
    lesson_md: string | null;
  }>(
    db
      .prepare(
        `SELECT t.id, t.slug, t.title, t.blurb, t.importance, t.guide_md,
                ph.title AS phase_title, ph.idx AS phase_idx,
                COALESCE(p.status, 'todo') AS status,
                (SELECT content_md FROM lessons l WHERE l.topic_id = t.id AND l.status='done') AS lesson_md
           FROM topics t
           JOIN phases ph ON ph.id = t.phase_id
           LEFT JOIN progress p ON p.topic_id = t.id
          WHERE t.roadmap_id = ?
          ORDER BY t.idx`,
      )
      .all(roadmapId),
  );

  const topics: ExportTopic[] = topicRows.map((t) => {
    const resources = rows<{ kind: string; title: string; url: string; source: string; why: string }>(
      db
        .prepare('SELECT kind, title, url, source, why FROM resources WHERE topic_id = ? ORDER BY idx')
        .all(t.id),
    );
    const cardRows = rows<Card>(db.prepare('SELECT * FROM cards WHERE topic_id = ?').all(t.id));
    return {
      ...t,
      resources,
      cards: cardRows.map((c) => ({
        kind: c.kind,
        context: c.context ?? '',
        question: c.front,
        answer: c.back,
        choices: c.choices_json ? (JSON.parse(c.choices_json) as string[]) : null,
        answer_idx: c.answer_idx,
      })),
    };
  });

  return { id: roadmap.id, title: roadmap.title, summary: roadmap.summary, topics };
}

/* ---------------------------------------------------------------- extend */

export interface ExistingStructure {
  title: string;
  summary: string;
  phases: { title: string; topicSlugs: { slug: string; title: string }[] }[];
}

/** The current phases/topics of a roadmap, for feeding the extend agent. */
export function getStructureForExtend(roadmapId: string): ExistingStructure | null {
  const roadmap = row<Roadmap>(db.prepare('SELECT * FROM roadmaps WHERE id = ?').get(roadmapId));
  if (!roadmap) return null;

  const phases = rows<{ id: string; title: string }>(
    db.prepare('SELECT id, title FROM phases WHERE roadmap_id = ? ORDER BY idx').all(roadmapId),
  );
  return {
    title: roadmap.title,
    summary: roadmap.summary,
    phases: phases.map((ph) => ({
      title: ph.title,
      topicSlugs: rows<{ slug: string; title: string }>(
        db.prepare('SELECT slug, title FROM topics WHERE phase_id = ? ORDER BY idx').all(ph.id),
      ),
    })),
  };
}

export interface ExtensionInput {
  phases: {
    title: string;
    summary: string;
    topics: { slug: string; title: string; blurb: string; importance: 'core' | 'optional' }[];
  }[];
  edges: [string, string][];
}

/**
 * Appends new phases and topics to a roadmap. Purely additive: existing rows are
 * never read for mutation, so nothing already researched or completed is
 * disturbed. New phases continue the idx sequence; new topics continue the
 * global topic idx sequence and are queued for enrichment like any other.
 *
 * Edges may link an existing topic (by slug) to a new one, which is how the
 * extension attaches to the roadmap. Slugs that collide with existing topics are
 * skipped rather than overwriting them.
 *
 * Returns the number of topics actually added.
 */
export function appendExtension(roadmapId: string, input: ExtensionInput): number {
  const ts = nowIso();

  // Map every existing slug → topic id so edges can reference prior work, and so
  // a duplicate slug in the extension is dropped instead of clobbering.
  const idBySlug = new Map<string, string>(
    rows<{ slug: string; id: string }>(
      db.prepare('SELECT slug, id FROM topics WHERE roadmap_id = ?').all(roadmapId),
    ).map((t) => [t.slug, t.id]),
  );

  const maxPhaseIdx =
    row<{ m: number | null }>(db.prepare('SELECT MAX(idx) AS m FROM phases WHERE roadmap_id = ?').get(roadmapId))
      ?.m ?? -1;
  const maxTopicIdx =
    row<{ m: number | null }>(db.prepare('SELECT MAX(idx) AS m FROM topics WHERE roadmap_id = ?').get(roadmapId))
      ?.m ?? -1;

  let added = 0;
  db.exec('BEGIN');
  try {
    const insertPhase = db.prepare(
      'INSERT INTO phases (id, roadmap_id, idx, title, summary) VALUES (?,?,?,?,?)',
    );
    const insertTopic = db.prepare(
      `INSERT INTO topics (id, roadmap_id, phase_id, idx, slug, title, blurb, importance)
       VALUES (?,?,?,?,?,?,?,?)`,
    );
    const insertProgress = db.prepare('INSERT INTO progress (topic_id, status, updated_at) VALUES (?,?,?)');
    const insertJob = db.prepare(
      'INSERT INTO jobs (id, kind, target_id, status, sort_key, created_at, updated_at) VALUES (?,?,?,?,?,?,?)',
    );
    const insertEdge = db.prepare(
      'INSERT OR IGNORE INTO topic_edges (roadmap_id, from_topic_id, to_topic_id) VALUES (?,?,?)',
    );

    let phaseIdx = maxPhaseIdx + 1;
    let topicIdx = maxTopicIdx + 1;

    for (const phase of input.phases) {
      const phaseId = newId('ph');
      insertPhase.run(phaseId, roadmapId, phaseIdx++, decodeEntities(phase.title), decodeEntities(phase.summary));
      for (const topic of phase.topics) {
        if (idBySlug.has(topic.slug)) continue; // don't overwrite an existing slug
        const topicId = newId('tp');
        idBySlug.set(topic.slug, topicId);
        insertTopic.run(
          topicId,
          roadmapId,
          phaseId,
          topicIdx,
          topic.slug,
          decodeEntities(topic.title),
          decodeEntities(topic.blurb),
          topic.importance,
        );
        insertProgress.run(topicId, 'todo', ts);
        // sort_key = idx so extended topics research after the original ones.
        insertJob.run(newId('job'), 'enrich', topicId, 'queued', topicIdx, ts, ts);
        topicIdx++;
        added++;
      }
      // A project closes each new phase too.
      insertJob.run(newId('job'), 'project', phaseId, 'queued', topicIdx - 0.5, ts, ts);
      setProjectStatus(phaseId, 'pending');
    }

    for (const [from, to] of input.edges) {
      const a = idBySlug.get(from);
      const b = idBySlug.get(to);
      if (!a || !b || a === b) continue;
      insertEdge.run(roadmapId, a, b);
    }

    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  return added;
}
