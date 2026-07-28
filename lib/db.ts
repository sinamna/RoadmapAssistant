import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const DB_PATH = process.env.ROADMAP_DB ?? path.join(ROOT, 'data', 'roadmap-assistant.db');

// Next dev reloads modules on every edit, and `next build` spins up several
// worker processes that evaluate route modules. Cache the handle on globalThis
// so a reload reuses it, and open lazily so merely importing this module during
// the build never touches the file.
const globalForDb = globalThis as unknown as { __roadmapAssistantDb?: DatabaseSync };

/**
 * Columns added after the first release. `CREATE TABLE IF NOT EXISTS` cannot add
 * them to a database that already exists, so each one is applied by hand if
 * absent. Adding a nullable/defaulted column is safe to re-run and cheap.
 */
const MIGRATIONS: { table: string; column: string; ddl: string }[] = [
  { table: 'jobs', column: 'sort_key', ddl: 'ALTER TABLE jobs ADD COLUMN sort_key REAL NOT NULL DEFAULT 0' },
  { table: 'cards', column: 'context', ddl: "ALTER TABLE cards ADD COLUMN context TEXT NOT NULL DEFAULT ''" },
  { table: 'cards', column: 'why', ddl: "ALTER TABLE cards ADD COLUMN why TEXT NOT NULL DEFAULT ''" },
  { table: 'focus_plans', column: 'name', ddl: "ALTER TABLE focus_plans ADD COLUMN name TEXT NOT NULL DEFAULT ''" },
  { table: 'focus_plans', column: 'start_date', ddl: 'ALTER TABLE focus_plans ADD COLUMN start_date TEXT' },
  { table: 'focus_plans', column: 'end_date', ddl: 'ALTER TABLE focus_plans ADD COLUMN end_date TEXT' },
  { table: 'cards', column: 'answer_idxs', ddl: 'ALTER TABLE cards ADD COLUMN answer_idxs TEXT' },
];

function migrate(handle: DatabaseSync): void {
  for (const m of MIGRATIONS) {
    const cols = handle.prepare(`PRAGMA table_info(${m.table})`).all() as { name: string }[];
    if (cols.length === 0) continue; // table not created yet; schema.sql handles it
    if (cols.some((c) => c.name === m.column)) continue;
    handle.exec(m.ddl);
  }
}

function open(): DatabaseSync {
  mkdirSync(path.dirname(DB_PATH), { recursive: true });
  // timeout: concurrent writers (the build's workers, the enrichment queue, and
  // a request all at once) wait for the lock instead of failing outright.
  const handle = new DatabaseSync(DB_PATH, { timeout: 10_000 });
  handle.exec('PRAGMA busy_timeout = 10000');
  handle.exec(readFileSync(path.join(ROOT, 'db', 'schema.sql'), 'utf8'));
  migrate(handle);
  return handle;
}

function handle(): DatabaseSync {
  return (globalForDb.__roadmapAssistantDb ??= open());
}

/**
 * Lazy proxy: the connection is opened on the first actual query rather than at
 * import time. Consumers use it exactly like a DatabaseSync.
 */
export const db = new Proxy({} as DatabaseSync, {
  get(_target, prop, receiver) {
    const real = handle();
    const value = Reflect.get(real, prop, real);
    return typeof value === 'function' ? value.bind(real) : value;
  },
});

/**
 * node:sqlite hands back rows with a null prototype, which React Server
 * Components refuse to serialize across to client components ("Classes or null
 * prototypes are not supported"). Every row leaving this module gets copied into
 * a plain object first.
 */
export function row<T>(value: unknown): T | null {
  return value == null ? null : ({ ...(value as object) } as T);
}

export function rows<T>(values: unknown[]): T[] {
  return values.map((v) => ({ ...(v as object) }) as T);
}

export const nowIso = () => new Date().toISOString();

export const newId = (prefix: string) =>
  `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
