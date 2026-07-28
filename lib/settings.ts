import { kvGet, kvSet } from './queries.ts';

/**
 * Runtime-configurable settings, editable from the app's Settings panel.
 *
 * These override the compile-time / env defaults so the user can point RoadmapAssistant
 * at their own API key and pick a different model per kind of work — cheap models
 * for gathering and structure, an expensive one for full lessons.
 *
 * Stored as a single JSON blob in the `kv` table under `settings`. Env vars
 * (ROADMAP_MODEL, ROADMAP_LESSON_MODEL, ROADMAP_UTILIZATION_CEILING, …) act as
 * the seed defaults, so an untouched install behaves exactly as before.
 */

export type Effort = 'low' | 'medium' | 'high' | 'xhigh' | 'max';

/** The distinct calls the app makes, each independently model-configurable. */
export type TaskKind =
  | 'skeleton' // roadmap outline
  | 'enrich' // gather real web resources (uses WebSearch/WebFetch)
  | 'lesson' // full visual lesson
  | 'qa' // follow-up questions inside a lesson
  | 'cards' // review flashcards / quizzes
  | 'extend' // add new phases to an existing roadmap
  | 'project'; // practice project at the end of a phase

export interface TaskModel {
  model: string;
  effort: Effort;
}

export interface Settings {
  /**
   * Optional Anthropic API key. When set, Claude calls bill against this key
   * instead of the machine's Claude Code login. Empty = use the Claude Code
   * subscription (the default).
   */
  apiKey: string | null;
  /**
   * Optional OpenAI API key. When a task's model is an OpenAI model (gpt-*, o*),
   * the call routes to the OpenAI API using this key instead of Claude.
   */
  openaiApiKey: string | null;
  /** Optional custom API base URL (gateway / proxy). */
  baseUrl: string | null;
  /**
   * Stop starting background research once plan utilization reaches this
   * percentage, leaving the rest of the session for interactive use.
   */
  utilizationCeiling: number;
  /** Per-task model + effort. */
  tasks: Record<TaskKind, TaskModel>;
}

export const TASK_KINDS: TaskKind[] = [
  'skeleton',
  'enrich',
  'lesson',
  'qa',
  'cards',
  'extend',
  'project',
];

/** Human labels + descriptions for the settings UI. */
export const TASK_META: Record<TaskKind, { label: string; description: string }> = {
  skeleton: { label: 'Roadmap outline', description: 'Break a topic into phases and topics.' },
  enrich: { label: 'Gather resources', description: 'Find real videos, articles and docs on the web.' },
  lesson: { label: 'Write lesson', description: 'A full visual explainer with diagrams. The expensive one.' },
  qa: { label: 'Answer questions', description: 'Follow-up questions asked inside a lesson.' },
  cards: { label: 'Review cards', description: 'Generate flashcards and quiz questions.' },
  extend: { label: 'Extend roadmap', description: 'Append new phases to an existing roadmap.' },
  project: { label: 'Practice projects', description: 'Design the build that closes each phase.' },
};

/** A small, current set of suggested model ids, shown in the picker. Mixes
 *  Claude and OpenAI — the provider is chosen automatically from the id. */
export const SUGGESTED_MODELS: string[] = [
  'claude-opus-5',
  'claude-opus-4-8',
  'claude-sonnet-5',
  'claude-haiku-4-5-20251001',
  'gpt-5',
  'gpt-5-mini',
  'o3',
];

/** True when a model id belongs to OpenAI (routes through the OpenAI API). */
export function isOpenAIModel(model: string): boolean {
  return /^(gpt-|o[0-9]|chatgpt|text-|davinci|omni)/i.test(model.trim());
}

const EFFORTS: Effort[] = ['low', 'medium', 'high', 'xhigh', 'max'];

function envEffort(name: string, fallback: Effort): Effort {
  const v = process.env[name];
  return v && (EFFORTS as string[]).includes(v) ? (v as Effort) : fallback;
}

/**
 * Defaults, seeded from env so an untouched install matches the previous
 * hard-coded behaviour: Sonnet 5 for structure/research, Opus 4.8 for lessons.
 */
export function defaultSettings(): Settings {
  const baseModel = process.env.ROADMAP_MODEL ?? 'claude-sonnet-5';
  const baseEffort = envEffort('ROADMAP_EFFORT', 'high');
  const lessonModel = process.env.ROADMAP_LESSON_MODEL ?? 'claude-opus-4-8';
  const lessonEffort = envEffort('ROADMAP_LESSON_EFFORT', 'high');

  const base: TaskModel = { model: baseModel, effort: baseEffort };
  return {
    apiKey: process.env.ANTHROPIC_API_KEY ?? null,
    openaiApiKey: process.env.OPENAI_API_KEY ?? null,
    baseUrl: process.env.ROADMAP_ANTHROPIC_BASE_URL ?? process.env.ANTHROPIC_BASE_URL ?? null,
    utilizationCeiling: Number(process.env.ROADMAP_UTILIZATION_CEILING ?? 60),
    tasks: {
      skeleton: { ...base },
      enrich: { ...base },
      lesson: { model: lessonModel, effort: lessonEffort },
      qa: { ...base },
      cards: { ...base },
      extend: { ...base },
      project: { ...base },
    },
  };
}

function isEffort(v: unknown): v is Effort {
  return typeof v === 'string' && (EFFORTS as string[]).includes(v);
}

/** Merge a stored/partial blob over the defaults, discarding anything malformed. */
function coerce(raw: unknown): Settings {
  const d = defaultSettings();
  if (!raw || typeof raw !== 'object') return d;
  const o = raw as Record<string, unknown>;

  const apiKey = typeof o.apiKey === 'string' && o.apiKey.trim() ? o.apiKey.trim() : d.apiKey;
  const openaiApiKey =
    typeof o.openaiApiKey === 'string' && o.openaiApiKey.trim() ? o.openaiApiKey.trim() : d.openaiApiKey;
  const baseUrl = typeof o.baseUrl === 'string' && o.baseUrl.trim() ? o.baseUrl.trim() : d.baseUrl;

  let ceiling = d.utilizationCeiling;
  if (typeof o.utilizationCeiling === 'number' && Number.isFinite(o.utilizationCeiling)) {
    ceiling = Math.min(100, Math.max(1, Math.round(o.utilizationCeiling)));
  }

  const tasks = { ...d.tasks };
  const rawTasks = o.tasks as Record<string, unknown> | undefined;
  if (rawTasks && typeof rawTasks === 'object') {
    for (const k of TASK_KINDS) {
      const t = rawTasks[k] as Record<string, unknown> | undefined;
      if (t && typeof t === 'object') {
        const model = typeof t.model === 'string' && t.model.trim() ? t.model.trim() : tasks[k].model;
        const effort = isEffort(t.effort) ? t.effort : tasks[k].effort;
        tasks[k] = { model, effort };
      }
    }
  }

  return { apiKey, openaiApiKey, baseUrl, utilizationCeiling: ceiling, tasks };
}

// Cached so the hot path (overBudget, every job claim) isn't a DB read each call.
// Invalidated on save and on a short TTL so a manual DB edit is still picked up.
const cacheStore = globalThis as unknown as { __roadmapAssistantSettings?: { at: number; value: Settings } };
const TTL_MS = 5000;

export function loadSettings(): Settings {
  const cached = cacheStore.__roadmapAssistantSettings;
  if (cached && Date.now() - cached.at < TTL_MS) return cached.value;
  let value: Settings;
  try {
    const stored = kvGet('settings');
    value = stored ? coerce(JSON.parse(stored)) : defaultSettings();
  } catch {
    value = defaultSettings();
  }
  cacheStore.__roadmapAssistantSettings = { at: Date.now(), value };
  return value;
}

/** Shallow-merge a patch (as sent by the UI) and persist. Returns the result. */
export function saveSettings(patch: Partial<Settings>): Settings {
  const current = loadSettings();
  const next: Settings = {
    apiKey: patch.apiKey !== undefined ? normalizeNullable(patch.apiKey) : current.apiKey,
    openaiApiKey:
      patch.openaiApiKey !== undefined ? normalizeNullable(patch.openaiApiKey) : current.openaiApiKey,
    baseUrl: patch.baseUrl !== undefined ? normalizeNullable(patch.baseUrl) : current.baseUrl,
    utilizationCeiling: patch.utilizationCeiling ?? current.utilizationCeiling,
    tasks: patch.tasks ? { ...current.tasks, ...patch.tasks } : current.tasks,
  };
  const coerced = coerce(next);
  kvSet('settings', JSON.stringify(coerced));
  cacheStore.__roadmapAssistantSettings = { at: Date.now(), value: coerced };
  return coerced;
}

function normalizeNullable(v: string | null): string | null {
  if (v === null) return null;
  const t = v.trim();
  return t ? t : null;
}

/* ------------------------------------------------------------ resolution */

export function modelFor(task: TaskKind): string {
  return loadSettings().tasks[task].model;
}

export function effortFor(task: TaskKind): Effort {
  return loadSettings().tasks[task].effort;
}

export function utilizationCeiling(): number {
  return loadSettings().utilizationCeiling;
}

/**
 * Auth-related env vars for the spawned `claude` CLI. When the user has supplied
 * an API key, it (and any custom base URL) is injected so calls bill against the
 * key; otherwise nothing is set and the CLI uses the Claude Code login.
 */
export function authEnv(): Record<string, string> {
  const s = loadSettings();
  const env: Record<string, string> = {};
  if (s.apiKey) env.ANTHROPIC_API_KEY = s.apiKey;
  if (s.baseUrl) env.ANTHROPIC_BASE_URL = s.baseUrl;
  return env;
}

/** Whether calls currently bill against a user-supplied key vs the CC login. */
export function usingApiKey(): boolean {
  return Boolean(loadSettings().apiKey);
}

/** The OpenAI API key, if configured. */
export function openaiApiKey(): string | null {
  return loadSettings().openaiApiKey;
}

/**
 * Settings safe to hand to the client: the raw API key is never sent, only
 * whether one is set and a masked hint of it.
 */
export interface RedactedSettings {
  apiKeySet: boolean;
  apiKeyHint: string | null;
  openaiApiKeySet: boolean;
  openaiApiKeyHint: string | null;
  baseUrl: string | null;
  utilizationCeiling: number;
  tasks: Record<TaskKind, TaskModel>;
  suggestedModels: string[];
  taskMeta: Record<TaskKind, { label: string; description: string }>;
}

export function redactedSettings(): RedactedSettings {
  const s = loadSettings();
  return {
    apiKeySet: Boolean(s.apiKey),
    apiKeyHint: s.apiKey ? maskKey(s.apiKey) : null,
    openaiApiKeySet: Boolean(s.openaiApiKey),
    openaiApiKeyHint: s.openaiApiKey ? maskKey(s.openaiApiKey) : null,
    baseUrl: s.baseUrl,
    utilizationCeiling: s.utilizationCeiling,
    tasks: s.tasks,
    suggestedModels: SUGGESTED_MODELS,
    taskMeta: TASK_META,
  };
}

function maskKey(key: string): string {
  if (key.length <= 10) return '••••';
  return `${key.slice(0, 7)}…${key.slice(-4)}`;
}
