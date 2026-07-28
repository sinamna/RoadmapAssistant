/**
 * Posts a macOS notification when review cards are due.
 *
 * Run hourly by the com.sina.roadmapassistant.notify LaunchAgent. Reads the database
 * directly rather than hitting the server so it works even if the web process
 * is down. Notifies at most once per calendar day to avoid nagging.
 */
import { DatabaseSync } from 'node:sqlite';
import { execFile } from 'node:child_process';
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** Today's focus-plan status, or null when no plan is active. Mirrors the
 *  server's getFocusToday, computed directly so the reminder works offline. */
function focusStatus(db, now) {
  const plan = db
    .prepare('SELECT * FROM focus_plans WHERE active = 1 ORDER BY updated_at DESC LIMIT 1')
    .get();
  if (!plan) return null;
  let ids = [];
  try {
    // roadmap_ids is a JSON array of {id, weight} (older plans: plain strings).
    ids = JSON.parse(plan.roadmap_ids)
      .map((x) => (typeof x === 'string' ? x : x && typeof x.id === 'string' ? x.id : null))
      .filter(Boolean);
  } catch {
    return null;
  }
  if (!ids.length) return null;

  const today = now.slice(0, 10);
  // Stay quiet outside the plan's period.
  if (plan.start_date && today < plan.start_date) return null;
  if (plan.end_date && today > plan.end_date) return null;

  const ph = ids.map(() => '?').join(',');
  const doneToday = db
    .prepare(
      `SELECT COUNT(*) AS n FROM topics t JOIN progress p ON p.topic_id = t.id
        WHERE t.roadmap_id IN (${ph}) AND p.status = 'done' AND substr(p.completed_at,1,10) = ?`,
    )
    .get(...ids, today).n;
  const upcoming = db
    .prepare(
      `SELECT COUNT(*) AS n FROM topics t LEFT JOIN progress p ON p.topic_id = t.id
        WHERE t.roadmap_id IN (${ph}) AND COALESCE(p.status,'todo') NOT IN ('done','skip')`,
    )
    .get(...ids).n;
  const due = db
    .prepare(
      `SELECT COUNT(*) AS n FROM reviews v JOIN cards c ON c.id = v.card_id JOIN topics t ON t.id = c.topic_id
        WHERE v.due_at IS NOT NULL AND v.due_at <= ? AND t.roadmap_id IN (${ph})`,
    )
    .get(now, ...ids).n;

  return { remaining: Math.max(0, Math.min(plan.topics_per_day - doneToday, upcoming)), due };
}

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const DB_PATH = process.env.ROADMAP_DB ?? path.join(ROOT, 'data', 'roadmap-assistant.db');
const STAMP = path.join(ROOT, 'data', '.last-notified');
const PORT = process.env.ROADMAP_PORT ?? '3939';
const QUIET_BEFORE = 8; // don't notify before 08:00
const QUIET_AFTER = 22; // or after 22:00

if (!existsSync(DB_PATH)) process.exit(0);

const hour = new Date().getHours();
if (hour < QUIET_BEFORE || hour >= QUIET_AFTER) process.exit(0);

const today = new Date().toISOString().slice(0, 10);
if (existsSync(STAMP) && readFileSync(STAMP, 'utf8').trim() === today) process.exit(0);

const now = new Date().toISOString();
const db = new DatabaseSync(DB_PATH, { readOnly: true });

const { n } = db.prepare(
  'SELECT COUNT(*) AS n FROM reviews WHERE due_at IS NOT NULL AND due_at <= ?',
).get(now);

// If a focus plan is active, lead with today's topic quota and the reviews that
// fall within its roadmaps; otherwise fall back to the plain reviews reminder.
const focus = focusStatus(db, now);
db.close();

let body;
let subtitle = `localhost:${PORT}/review`;
if (focus && (focus.remaining > 0 || focus.due > 0)) {
  const parts = [];
  if (focus.remaining > 0) parts.push(`${focus.remaining} topic${focus.remaining === 1 ? '' : 's'} to learn`);
  if (focus.due > 0) parts.push(`${focus.due} review${focus.due === 1 ? '' : 's'}`);
  body = `Focus: ${parts.join(' · ')} today`;
  subtitle = `localhost:${PORT}`;
} else if (n) {
  body = `${n} card${n === 1 ? '' : 's'} ready for review`;
} else {
  process.exit(0);
}

const script = `display notification ${JSON.stringify(body)} with title "Roadmap Assistant" subtitle ${JSON.stringify(subtitle)} sound name "Ping"`;

execFile('/usr/bin/osascript', ['-e', script], (err) => {
  if (err) {
    console.error('notify failed:', err.message);
    process.exit(1);
  }
  mkdirSync(path.dirname(STAMP), { recursive: true });
  writeFileSync(STAMP, today);
  console.log(`notified: ${body}`);
});
