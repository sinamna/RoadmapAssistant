import {
  redactedSettings,
  saveSettings,
  TASK_KINDS,
  type Effort,
  type Settings,
  type TaskKind,
  type TaskModel,
} from '@/lib/settings';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Current settings, with the API key redacted to a masked hint. */
export async function GET() {
  return Response.json(redactedSettings(), { headers: { 'cache-control': 'no-store' } });
}

const EFFORTS: Effort[] = ['low', 'medium', 'high', 'xhigh', 'max'];

/**
 * Update settings. The body is a partial patch: only the fields present are
 * changed. `apiKey` is special —
 *   - omit it entirely to leave the stored key untouched,
 *   - send "" or null to clear it (back to the Claude Code login),
 *   - send a value to set it.
 */
export async function PUT(req: Request) {
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return Response.json({ error: 'Invalid JSON body.' }, { status: 400 });
  }

  const patch: Partial<Settings> = {};

  if ('apiKey' in body) {
    const v = body.apiKey;
    patch.apiKey = v === null || v === '' ? null : typeof v === 'string' ? v : undefined;
  }
  if ('openaiApiKey' in body) {
    const v = body.openaiApiKey;
    patch.openaiApiKey = v === null || v === '' ? null : typeof v === 'string' ? v : undefined;
  }
  if ('baseUrl' in body) {
    const v = body.baseUrl;
    patch.baseUrl = v === null || v === '' ? null : typeof v === 'string' ? v : undefined;
  }
  if (typeof body.utilizationCeiling === 'number') {
    patch.utilizationCeiling = body.utilizationCeiling;
  }
  if (body.tasks && typeof body.tasks === 'object') {
    const incoming = body.tasks as Record<string, unknown>;
    const tasks: Partial<Record<TaskKind, TaskModel>> = {};
    for (const k of TASK_KINDS) {
      const t = incoming[k] as Record<string, unknown> | undefined;
      if (t && typeof t === 'object') {
        const model = typeof t.model === 'string' ? t.model : undefined;
        const effort = EFFORTS.includes(t.effort as Effort) ? (t.effort as Effort) : undefined;
        if (model || effort) {
          // coerce() in saveSettings fills any missing field from the current value.
          tasks[k] = { model: model ?? '', effort: effort ?? ('high' as Effort) };
        }
      }
    }
    if (Object.keys(tasks).length) patch.tasks = tasks as Record<TaskKind, TaskModel>;
  }

  saveSettings(patch);
  // Return the redacted view (never the raw key) so the client refreshes its
  // masked key hint and any coerced values.
  return Response.json(redactedSettings(), { headers: { 'cache-control': 'no-store' } });
}
