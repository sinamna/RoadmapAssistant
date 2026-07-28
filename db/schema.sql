-- RoadmapAssistant schema. Applied idempotently on every boot by lib/db.ts.

PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS roadmaps (
  id          TEXT PRIMARY KEY,
  title       TEXT NOT NULL,
  summary     TEXT NOT NULL DEFAULT '',
  prompt      TEXT NOT NULL,
  status      TEXT NOT NULL DEFAULT 'ready',   -- generating | ready | failed
  created_at  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS phases (
  id          TEXT PRIMARY KEY,
  roadmap_id  TEXT NOT NULL REFERENCES roadmaps(id) ON DELETE CASCADE,
  idx         INTEGER NOT NULL,
  title       TEXT NOT NULL,
  summary     TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS phases_roadmap ON phases(roadmap_id, idx);

CREATE TABLE IF NOT EXISTS topics (
  id            TEXT PRIMARY KEY,
  roadmap_id    TEXT NOT NULL REFERENCES roadmaps(id) ON DELETE CASCADE,
  phase_id      TEXT NOT NULL REFERENCES phases(id) ON DELETE CASCADE,
  idx           INTEGER NOT NULL,
  slug          TEXT NOT NULL,
  title         TEXT NOT NULL,
  blurb         TEXT NOT NULL DEFAULT '',
  importance    TEXT NOT NULL DEFAULT 'core',     -- core | optional
  guide_md      TEXT,
  enrich_status TEXT NOT NULL DEFAULT 'pending',  -- pending | running | done | failed
  enrich_error  TEXT,
  UNIQUE (roadmap_id, slug)
);
CREATE INDEX IF NOT EXISTS topics_roadmap ON topics(roadmap_id);
CREATE INDEX IF NOT EXISTS topics_enrich ON topics(enrich_status);

CREATE TABLE IF NOT EXISTS topic_edges (
  roadmap_id    TEXT NOT NULL REFERENCES roadmaps(id) ON DELETE CASCADE,
  from_topic_id TEXT NOT NULL REFERENCES topics(id) ON DELETE CASCADE,
  to_topic_id   TEXT NOT NULL REFERENCES topics(id) ON DELETE CASCADE,
  PRIMARY KEY (from_topic_id, to_topic_id)
);
CREATE INDEX IF NOT EXISTS edges_roadmap ON topic_edges(roadmap_id);

CREATE TABLE IF NOT EXISTS resources (
  id           TEXT PRIMARY KEY,
  topic_id     TEXT NOT NULL REFERENCES topics(id) ON DELETE CASCADE,
  idx          INTEGER NOT NULL,
  kind         TEXT NOT NULL,   -- video | article | docs | course | paper | repo
  title        TEXT NOT NULL,
  url          TEXT NOT NULL,
  source       TEXT NOT NULL DEFAULT '',
  duration_min INTEGER,
  why          TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS resources_topic ON resources(topic_id, idx);

CREATE TABLE IF NOT EXISTS progress (
  topic_id     TEXT PRIMARY KEY REFERENCES topics(id) ON DELETE CASCADE,
  status       TEXT NOT NULL DEFAULT 'todo',   -- todo | learning | done | skip
  completed_at TEXT,
  updated_at   TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS cards (
  id          TEXT PRIMARY KEY,
  topic_id    TEXT NOT NULL REFERENCES topics(id) ON DELETE CASCADE,
  -- recall | scenario | predict | code | compare | diagnose
  -- (older rows may still hold the original flash | quiz)
  kind        TEXT NOT NULL,
  -- Optional setup shown above the question: snippet, config, log, metric.
  context     TEXT NOT NULL DEFAULT '',
  -- One line on why this matters in practice.
  why         TEXT NOT NULL DEFAULT '',
  front       TEXT NOT NULL,
  back        TEXT NOT NULL DEFAULT '',
  choices_json TEXT,           -- quiz only: JSON array of strings
  answer_idx  INTEGER,         -- quiz only: single correct index (legacy/single-answer)
  answer_idxs TEXT,            -- quiz only: JSON array of correct indices (multi-select)
  explanation TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS cards_topic ON cards(topic_id);

-- due_at NULL means dormant: the card exists but its topic isn't marked done yet.
CREATE TABLE IF NOT EXISTS reviews (
  card_id          TEXT PRIMARY KEY REFERENCES cards(id) ON DELETE CASCADE,
  ease             REAL NOT NULL DEFAULT 2.5,
  interval_days    INTEGER NOT NULL DEFAULT 0,
  reps             INTEGER NOT NULL DEFAULT 0,
  lapses           INTEGER NOT NULL DEFAULT 0,
  due_at           TEXT,
  last_reviewed_at TEXT
);
CREATE INDEX IF NOT EXISTS reviews_due ON reviews(due_at);

CREATE TABLE IF NOT EXISTS review_log (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  card_id     TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
  grade       INTEGER NOT NULL,
  reviewed_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS review_log_time ON review_log(reviewed_at);

-- A hands-on build at the end of each phase: the thing that turns "I read about
-- it" into "I've done it". One per phase.
CREATE TABLE IF NOT EXISTS projects (
  id           TEXT PRIMARY KEY,
  roadmap_id   TEXT NOT NULL REFERENCES roadmaps(id) ON DELETE CASCADE,
  phase_id     TEXT NOT NULL REFERENCES phases(id) ON DELETE CASCADE,
  title        TEXT NOT NULL,
  pitch        TEXT NOT NULL DEFAULT '',   -- one line: what you'll have built
  brief_md     TEXT NOT NULL DEFAULT '',   -- what to build and what "done" means
  est_hours    REAL,
  stretch      TEXT NOT NULL DEFAULT '',   -- optional extension once it works
  gen_status   TEXT NOT NULL DEFAULT 'pending',  -- pending | running | done | failed
  gen_error    TEXT,
  created_at   TEXT NOT NULL,
  UNIQUE (phase_id)
);
CREATE INDEX IF NOT EXISTS projects_roadmap ON projects(roadmap_id);

CREATE TABLE IF NOT EXISTS project_tasks (
  id         TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  idx        INTEGER NOT NULL,
  text       TEXT NOT NULL,
  hint       TEXT NOT NULL DEFAULT '',
  done       INTEGER NOT NULL DEFAULT 0,
  done_at    TEXT
);
CREATE INDEX IF NOT EXISTS project_tasks_project ON project_tasks(project_id, idx);

-- A comprehensive, visual-first lesson for one topic, generated on demand at the
-- user's request (not by background research). Separate from topics.guide_md
-- because it is large and optional; generating one clears the short default
-- guide, since the lesson supersedes it.
CREATE TABLE IF NOT EXISTS lessons (
  id          TEXT PRIMARY KEY,
  topic_id    TEXT NOT NULL REFERENCES topics(id) ON DELETE CASCADE,
  content_md  TEXT NOT NULL DEFAULT '',
  status      TEXT NOT NULL DEFAULT 'pending',  -- pending | running | done | failed
  error       TEXT,
  model       TEXT NOT NULL DEFAULT '',
  diagrams    INTEGER NOT NULL DEFAULT 0,       -- mermaid blocks, for the badge
  words       INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL,
  UNIQUE (topic_id)
);
CREATE INDEX IF NOT EXISTS lessons_status ON lessons(status);

-- Follow-up questions a learner asks inside a lesson. Each row is one Q&A turn;
-- prior turns for the same topic are fed back as context so it reads as a thread.
CREATE TABLE IF NOT EXISTS qa (
  id          TEXT PRIMARY KEY,
  topic_id    TEXT NOT NULL REFERENCES topics(id) ON DELETE CASCADE,
  question    TEXT NOT NULL,
  answer      TEXT NOT NULL DEFAULT '',
  status      TEXT NOT NULL DEFAULT 'pending',  -- pending | running | done | failed
  error       TEXT,
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS qa_topic ON qa(topic_id, created_at);

CREATE TABLE IF NOT EXISTS jobs (
  id         TEXT PRIMARY KEY,
  kind       TEXT NOT NULL,      -- enrich | project
  target_id  TEXT NOT NULL,      -- topic id, or phase id for kind='project'
  status     TEXT NOT NULL,      -- queued | running | done | failed
  attempts   INTEGER NOT NULL DEFAULT 0,
  error      TEXT,
  -- Position in the roadmap's reading order. Topic jobs use the topic index;
  -- a phase's project job sits just after its last topic (idx + 0.5), so
  -- research works top-to-bottom and each project lands at the end of its
  -- section rather than after everything else.
  sort_key   REAL NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS jobs_status ON jobs(status, created_at);

-- Small key/value store for state that should survive a restart — currently the
-- last observed plan utilization, so the UI can show it before the first Claude
-- call of a new process.
CREATE TABLE IF NOT EXISTS kv (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- A committed study period over one or a few roadmaps at N topics/day. The app
-- surfaces today's topics and their due review cards during the period, and the
-- daily reminder nudges you toward the day's quota. One plan is active at a time.
CREATE TABLE IF NOT EXISTS focus_plans (
  id             TEXT PRIMARY KEY,
  name           TEXT NOT NULL DEFAULT '',
  roadmap_ids    TEXT NOT NULL,               -- JSON array of {id, weight}
  topics_per_day INTEGER NOT NULL DEFAULT 2,
  start_date     TEXT,                         -- 'YYYY-MM-DD', optional
  end_date       TEXT,                         -- 'YYYY-MM-DD', optional
  active         INTEGER NOT NULL DEFAULT 1,
  created_at     TEXT NOT NULL,
  updated_at     TEXT NOT NULL
);
