export type TopicStatus = 'todo' | 'learning' | 'done' | 'skip';
export type Importance = 'core' | 'optional';
export type EnrichStatus = 'pending' | 'running' | 'done' | 'failed';
export type ResourceKind = 'video' | 'article' | 'docs' | 'course' | 'paper' | 'repo';
export type CardKind = 'flash' | 'quiz';

export interface Roadmap {
  id: string;
  title: string;
  summary: string;
  prompt: string;
  status: 'generating' | 'ready' | 'failed';
  created_at: string;
}

export interface Phase {
  id: string;
  roadmap_id: string;
  idx: number;
  title: string;
  summary: string;
}

export interface Topic {
  id: string;
  roadmap_id: string;
  phase_id: string;
  idx: number;
  slug: string;
  title: string;
  blurb: string;
  importance: Importance;
  guide_md: string | null;
  enrich_status: EnrichStatus;
  enrich_error: string | null;
}

export interface Resource {
  id: string;
  topic_id: string;
  idx: number;
  kind: ResourceKind;
  title: string;
  url: string;
  source: string;
  duration_min: number | null;
  why: string;
}

export interface Card {
  id: string;
  topic_id: string;
  /** recall | scenario | predict | code | compare | diagnose (older: flash | quiz) */
  kind: string;
  /** Optional setup shown above the question: snippet, config, log, metric. */
  context: string;
  /** One line on why this matters in practice. */
  why: string;
  front: string;
  back: string;
  choices_json: string | null;
  /** Single correct index (legacy / single-answer questions). */
  answer_idx: number | null;
  /** JSON array of all correct indices — present for multi-select questions. */
  answer_idxs: string | null;
  explanation: string;
}

export interface Edge {
  from_topic_id: string;
  to_topic_id: string;
}

/** A topic joined with its progress status, as the UI consumes it. */
export interface TopicWithStatus extends Topic {
  status: TopicStatus;
  resource_count: number;
}

export interface ProjectTask {
  id: string;
  project_id: string;
  idx: number;
  text: string;
  hint: string;
  done: number;
  done_at: string | null;
}

/** The hands-on build that closes out a phase. */
export interface Project {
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
  tasks: ProjectTask[];
}

/** Everything the roadmap page needs, in one payload. */
export interface RoadmapDetail {
  roadmap: Roadmap;
  phases: Phase[];
  topics: TopicWithStatus[];
  edges: Edge[];
  projects: Project[];
}

/** A card plus its scheduling row, as the review UI consumes it. */
export interface DueCard extends Card {
  topic_title: string;
  roadmap_title: string;
  choices: string[] | null;
  /** All correct indices (≥2 = multi-select). Null for open questions. */
  answerIdxs: number[] | null;
}
