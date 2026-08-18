import { query } from '@anthropic-ai/claude-agent-sdk';
import { currentBridge, ensureSocksBridge, parseSocks } from '../socks-bridge.ts';
import { kvGet, kvSet } from '../queries.ts';
import {
  authEnv,
  effortFor,
  isOpenAIModel,
  modelFor,
  openaiApiKey,
  type Effort,
  type TaskKind,
} from '../settings.ts';
import type { z } from 'zod';

/**
 * Wrapper around the Claude Agent SDK.
 *
 * Auth comes from the machine's existing Claude Code login — there is no
 * ANTHROPIC_API_KEY anywhere in this app. `settingSources: []` keeps the user's
 * ~/.claude settings (permissions, hooks, MCP servers) out of these runs so the
 * app behaves the same regardless of how Claude Code is configured.
 */

/**
 * Sonnet 5 at high effort. Enrichment is 40+ web-research runs per roadmap, which
 * is heavy enough to exhaust a Claude Code session on an Opus-tier model; Sonnet
 * 5 does the search-and-select work at a fraction of the spend.
 */
export const MODEL = process.env.ROADMAP_MODEL ?? 'claude-sonnet-5';
export const EFFORT = (process.env.ROADMAP_EFFORT ?? 'high') as
  | 'low'
  | 'medium'
  | 'high'
  | 'xhigh'
  | 'max';

export type ProgressEvent =
  | { type: 'status'; message: string }
  | { type: 'tool'; name: string; detail: string };

/* ----------------------------------------------------------------- proxying */

/**
 * Environment handed to the spawned `claude` binary.
 *
 * The Agent SDK runs Claude Code as a child process, so proxy configuration has
 * to reach it as environment variables — setting them on this Node process is
 * not enough once `env` is supplied. The bundled CLI honours HTTPS_PROXY,
 * HTTP_PROXY, NO_PROXY, NODE_EXTRA_CA_CERTS and ANTHROPIC_BASE_URL.
 *
 * `ROADMAP_PROXY` is preferred over the ambient HTTPS_PROXY so that routing
 * Claude through a proxy doesn't silently also reroute anything else this app
 * talks to, and vice versa.
 */
export function configuredProxy(): string | undefined {
  return process.env.ROADMAP_PROXY ?? process.env.HTTPS_PROXY ?? process.env.https_proxy;
}

/**
 * Builds the env for the child CLI. `bridgeUrl` is the local HTTP bridge to use
 * in place of a SOCKS proxy (see lib/socks-bridge.ts) — the CLI honours
 * HTTPS_PROXY but rejects a `socks5://` value with "Unsupported protocol", so
 * SOCKS has to be tunnelled through a local CONNECT proxy instead.
 */
export function proxyEnv(bridgeUrl?: string | null): Record<string, string> {
  const env: Record<string, string> = {};

  const configured = configuredProxy();
  const proxy = bridgeUrl ?? configured;
  if (proxy) {
    env.HTTPS_PROXY = proxy;
    env.HTTP_PROXY = process.env.ROADMAP_HTTP_PROXY ?? proxy;
  }

  const noProxy = process.env.ROADMAP_NO_PROXY ?? process.env.NO_PROXY;
  if (noProxy) env.NO_PROXY = noProxy;

  // MITM proxies present their own certificate; without its CA the CLI's TLS
  // handshake fails with UNABLE_TO_VERIFY_LEAF_SIGNATURE.
  const ca = process.env.ROADMAP_PROXY_CA ?? process.env.NODE_EXTRA_CA_CERTS;
  if (ca) env.NODE_EXTRA_CA_CERTS = ca;

  const baseUrl = process.env.ROADMAP_ANTHROPIC_BASE_URL ?? process.env.ANTHROPIC_BASE_URL;
  if (baseUrl) env.ANTHROPIC_BASE_URL = baseUrl;

  return env;
}

/** Proxy URL with any `user:pass@` stripped, safe to print. */
export function redactProxy(url: string | undefined): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    if (u.username || u.password) {
      u.username = '***';
      u.password = '';
    }
    return u.toString();
  } catch {
    return '(malformed proxy URL)';
  }
}

/** Machine-readable routing state, for the UI banner. */
export interface RoutingInfo {
  enabled: boolean;
  /** Proxy as configured, credentials stripped. */
  proxy: string | null;
  kind: 'socks' | 'http' | null;
  /** True when a SOCKS bridge is up and actually carrying traffic. */
  bridged: boolean;
  bypass: string | null;
  customCa: boolean;
  /** Set when a proxy is configured but not currently usable. */
  problem: string | null;
}

export function routingInfo(): RoutingInfo {
  const configured = configuredProxy();
  const env = proxyEnv();

  if (!configured) {
    return {
      enabled: false,
      proxy: null,
      kind: null,
      bridged: false,
      bypass: env.NO_PROXY ?? null,
      customCa: Boolean(env.NODE_EXTRA_CA_CERTS),
      problem: null,
    };
  }

  const isSocks = /^socks5?h?:\/\//i.test(configured);
  const bridge = currentBridge();

  return {
    enabled: true,
    proxy: redactProxy(configured),
    kind: isSocks ? 'socks' : 'http',
    bridged: isSocks && Boolean(bridge),
    bypass: env.NO_PROXY ?? null,
    customCa: Boolean(env.NODE_EXTRA_CA_CERTS),
    // A SOCKS proxy without its bridge would silently fall back to direct
    // traffic, so surface that rather than reporting "proxied".
    problem: isSocks && !bridge ? 'SOCKS bridge not started yet' : null,
  };
}

/** One-line description of the active routing, for logs and diagnostics. */
export function proxyDescription(): string {
  const r = routingInfo();
  if (!r.enabled) return 'direct (no proxy)';
  const parts = [`via ${r.proxy}`];
  if (r.kind === 'socks') parts.push(r.bridged ? 'SOCKS bridged' : 'SOCKS bridge PENDING');
  if (r.bypass) parts.push(`bypass ${r.bypass}`);
  if (r.customCa) parts.push('custom CA');
  return parts.join(', ');
}

/**
 * Plan usage, assembled from two sources of differing reliability:
 *
 *  - `status` comes from `rate_limit_event` and is always populated. It is the
 *    dependable signal: 'allowed_warning' means the CLI itself thinks you are
 *    approaching the limit.
 *  - `utilization` (0-100) is frequently null on the event. We top it up from
 *    the SDK's `/usage` control request, which is explicitly marked experimental
 *    ("DO_NOT_RELY_ON_THIS_API_YET") — so it is treated as a bonus, never as a
 *    precondition. Callers must handle `utilization === null`.
 */
export interface RateLimitSnapshot {
  status: 'allowed' | 'allowed_warning' | 'rejected';
  utilization: number | null;
  utilizationSource: 'event' | 'usage-api' | null;
  rateLimitType: string | null;
  resetsAt: string | null;
  observedAt: string;
}

// Last snapshot seen by any run. Kept on globalThis so Next's dev reloads and
// the several route modules all read the same value.
const usageStore = globalThis as unknown as { __roadmapAssistantUsage?: RateLimitSnapshot | null };

export function latestRateLimit(): RateLimitSnapshot | null {
  if (usageStore.__roadmapAssistantUsage) return usageStore.__roadmapAssistantUsage;

  // Nothing observed yet in this process — fall back to the last value seen
  // before the restart, so the UI isn't blank until research next runs.
  try {
    const stored = kvGet('rate_limit');
    if (stored) {
      usageStore.__roadmapAssistantUsage = JSON.parse(stored) as RateLimitSnapshot;
      return usageStore.__roadmapAssistantUsage;
    }
  } catch {
    /* corrupt row — ignore and carry on with no snapshot */
  }
  return null;
}

function recordRateLimit(info: {
  status: 'allowed' | 'allowed_warning' | 'rejected';
  utilization?: number;
  rateLimitType?: string;
  resetsAt?: number;
}): void {
  const prev = usageStore.__roadmapAssistantUsage;
  const known = typeof info.utilization === 'number';

  // The event's `utilization` is usually absent. Don't let that erase a real
  // figure already obtained from the /usage request — status is what this event
  // reliably contributes.
  usageStore.__roadmapAssistantUsage = {
    status: info.status,
    utilization: known ? info.utilization! : (prev?.utilization ?? null),
    utilizationSource: known ? 'event' : (prev?.utilizationSource ?? null),
    rateLimitType: info.rateLimitType ?? prev?.rateLimitType ?? null,
    // resetsAt is epoch seconds on the wire.
    resetsAt: info.resetsAt
      ? new Date(info.resetsAt * 1000).toISOString()
      : (prev?.resetsAt ?? null),
    observedAt: new Date().toISOString(),
  };
  persist();
}

function persist(): void {
  try {
    if (usageStore.__roadmapAssistantUsage) kvSet('rate_limit', JSON.stringify(usageStore.__roadmapAssistantUsage));
  } catch {
    /* the DB may be momentarily locked; usage state isn't worth failing a run */
  }
}

/**
 * Best-effort top-up of `utilization` from the experimental /usage control
 * request. Any failure is swallowed: this is strictly a nice-to-have, and the
 * SDK warns the method may vanish in any release.
 *
 * Timing matters — this is a control request over the live session, so it must
 * be issued while the query is still open. Calling it once the `result` message
 * has arrived fails with "Query closed before response received".
 */
async function topUpUtilization(response: {
  usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET?: () => Promise<unknown>;
}): Promise<void> {
  try {
    const fn = response.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET;
    if (typeof fn !== 'function') return;

    const data = (await fn.call(response)) as {
      rate_limits_available?: boolean;
      rate_limits?: Record<string, { utilization: number | null; resets_at: string | null } | null>;
    };
    if (!data?.rate_limits_available || !data.rate_limits) return;

    // Gate on the SESSION window (the short, ~5-hour rolling limit) rather than
    // the weekly one, so background research isn't paused for days because the
    // 7-day window is high. The session is the window that resets soonest; ties
    // break toward higher utilization. A window without a reset time is treated
    // as far-off so it only wins when nothing shorter is reported.
    let chosen:
      | { utilization: number; resets_at: string | null; window: string; resetMs: number }
      | null = null;
    for (const [window, v] of Object.entries(data.rate_limits)) {
      if (v && typeof v.utilization === 'number') {
        const resetMs = v.resets_at ? Date.parse(v.resets_at) : Number.POSITIVE_INFINITY;
        if (
          !chosen ||
          resetMs < chosen.resetMs ||
          (resetMs === chosen.resetMs && v.utilization > chosen.utilization)
        ) {
          chosen = { utilization: v.utilization, resets_at: v.resets_at, window, resetMs };
        }
      }
    }
    if (!chosen) return;

    const prev = usageStore.__roadmapAssistantUsage;
    usageStore.__roadmapAssistantUsage = {
      status: prev?.status ?? 'allowed',
      utilization: chosen.utilization,
      utilizationSource: 'usage-api',
      rateLimitType: chosen.window,
      resetsAt: chosen.resets_at ?? prev?.resetsAt ?? null,
      observedAt: new Date().toISOString(),
    };
    persist();
  } catch {
    // Experimental API changed or is unavailable — keep whatever the event gave us.
  }
}

/** Cost and token usage of the most recent completed call. */
export interface CallCost {
  usd: number;
  inputTokens: number;
  outputTokens: number;
  turns: number;
}

const costStore = globalThis as unknown as { __roadmapAssistantLastCost?: CallCost };

export function lastCallCost(): CallCost | null {
  return costStore.__roadmapAssistantLastCost ?? null;
}

export interface RunOptions<T> {
  prompt: string;
  system: string;
  schema: Record<string, unknown>;
  validate: z.ZodType<T>;
  /**
   * Which kind of work this is. Selects the user-configured model and effort
   * from Settings (falling back to the seeded defaults). `model`/`effort` below
   * still win if given explicitly.
   */
  task?: TaskKind;
  /** Override the model for this call, ignoring the per-task setting. */
  model?: string;
  /** Override the effort for this call, ignoring the per-task setting. */
  effort?: Effort;
  /** Read-only web tools. Empty = no tools at all. */
  tools?: ('WebSearch' | 'WebFetch')[];
  maxTurns?: number;
  onProgress?: (e: ProgressEvent) => void;
  signal?: AbortSignal;
}

export type AgentErrorKind = 'auth' | 'limit' | 'refusal' | 'schema' | 'unknown';

/**
 * Usage/rate limits are temporary and apply to the whole account, not to the
 * topic being researched. They must not be treated as a per-job failure — see
 * the pause handling in lib/queue.ts.
 */
export function isLimitMessage(message: string): boolean {
  return /session limit|usage limit|rate limit|rate_limit|resets? \d|too many requests|429/i.test(
    message,
  );
}

// Note: written without a TS parameter property so `node --strip-types` can run
// this file directly (scripts/try-agent.ts).
export class AgentError extends Error {
  kind: AgentErrorKind;
  constructor(message: string, kind: AgentErrorKind = 'unknown') {
    super(message);
    this.name = 'AgentError';
    this.kind = kind;
  }
}

function describeTool(name: string, input: unknown): string {
  const i = (input ?? {}) as Record<string, unknown>;
  if (name === 'WebSearch' && typeof i.query === 'string') return i.query;
  if (name === 'WebFetch' && typeof i.url === 'string') return i.url;
  return '';
}

/* --------------------------------------------------------------- OpenAI */

/** Map our 5-level effort onto OpenAI reasoning effort (which has 3). */
function openaiReasoningEffort(e: Effort): 'low' | 'medium' | 'high' {
  if (e === 'low') return 'low';
  if (e === 'medium') return 'medium';
  return 'high';
}

/** undici dispatcher that routes OpenAI traffic through the configured proxy,
 *  or undefined for a direct connection. */
async function openaiDispatcher(): Promise<unknown> {
  const configured = configuredProxy();
  if (!configured) return undefined;
  let proxyUrl = configured;
  if (parseSocks(configured)) {
    const bridge = await ensureSocksBridge(configured);
    if (!bridge) {
      throw new AgentError('OpenAI: SOCKS bridge could not start; refusing to send traffic direct.', 'unknown');
    }
    proxyUrl = bridge.url;
  }
  try {
    // Imported lazily so the dispatcher is only pulled in when a proxy is
    // actually configured; undici is a direct dependency (see next.config.ts,
    // which keeps it external to the server bundle).
    const { ProxyAgent } = await import('undici');
    return new ProxyAgent(proxyUrl);
  } catch (err) {
    // A proxy was asked for, so failing open would silently send traffic direct.
    const message = err instanceof Error ? err.message : String(err);
    throw new AgentError(`OpenAI: proxy dispatcher unavailable (${message}); refusing to send traffic direct.`, 'unknown');
  }
}

interface OpenAIResponse {
  output_text?: string;
  output?: Array<{ content?: Array<{ type?: string; text?: string }> }>;
  usage?: { input_tokens?: number; output_tokens?: number };
}

function extractOpenAIText(data: OpenAIResponse): string {
  if (typeof data.output_text === 'string' && data.output_text) return data.output_text;
  const parts: string[] = [];
  for (const item of data.output ?? []) {
    for (const c of item.content ?? []) {
      if (c.type === 'output_text' && typeof c.text === 'string') parts.push(c.text);
    }
  }
  return parts.join('');
}

/**
 * Runs a structured call against the OpenAI Responses API instead of Claude,
 * for tasks whose configured model is an OpenAI model. Structured JSON via a
 * json_schema output format; `web_search` is enabled when the task needs tools.
 */
async function runOpenAIStructured<T>(opts: RunOptions<T>, model: string, effort: Effort): Promise<T> {
  const key = openaiApiKey();
  if (!key) {
    throw new AgentError(
      `"${model}" is an OpenAI model, but no OpenAI API key is set. Add one in Settings.`,
      'auth',
    );
  }

  const wantsWeb = (opts.tools ?? []).length > 0;
  const isReasoning = /^o[0-9]/i.test(model) || /^gpt-5/i.test(model);

  const body: Record<string, unknown> = {
    model,
    instructions: opts.system,
    input: opts.prompt,
    text: { format: { type: 'json_schema', name: 'output', schema: opts.schema, strict: false } },
  };
  if (wantsWeb) body.tools = [{ type: 'web_search' }];
  if (isReasoning) body.reasoning = { effort: openaiReasoningEffort(effort) };

  const base = process.env.OPENAI_BASE_URL ?? 'https://api.openai.com/v1';
  const dispatcher = await openaiDispatcher();

  let res: Response;
  try {
    res = await fetch(`${base}/responses`, {
      method: 'POST',
      headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: opts.signal,
      ...(dispatcher ? { dispatcher } : {}),
    } as RequestInit);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    throw new AgentError(`OpenAI request failed: ${message}`, isLimitMessage(message) ? 'limit' : 'unknown');
  }

  const raw = await res.text();
  if (!res.ok) {
    const kind: AgentErrorKind = res.status === 401 ? 'auth' : res.status === 429 ? 'limit' : 'unknown';
    throw new AgentError(`OpenAI ${res.status}: ${raw.slice(0, 400)}`, kind);
  }

  let data: OpenAIResponse;
  try {
    data = JSON.parse(raw) as OpenAIResponse;
  } catch {
    throw new AgentError('OpenAI returned a non-JSON response.', 'unknown');
  }

  const text = extractOpenAIText(data).trim();
  if (!text) throw new AgentError('OpenAI returned an empty result.', 'refusal');

  let structured: unknown;
  try {
    const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
    structured = JSON.parse((fenced ? fenced[1] : text).trim());
  } catch {
    throw new AgentError(`OpenAI did not return JSON. First 300 chars: ${text.slice(0, 300)}`, 'schema');
  }

  costStore.__roadmapAssistantLastCost = {
    usd: 0, // OpenAI doesn't return a dollar figure on the response
    inputTokens: data.usage?.input_tokens ?? 0,
    outputTokens: data.usage?.output_tokens ?? 0,
    turns: 1,
  };

  const parsed = opts.validate.safeParse(structured);
  if (!parsed.success) {
    throw new AgentError(
      `OpenAI output did not match the expected shape: ${parsed.error.issues
        .slice(0, 5)
        .map((i) => `${i.path.join('.')}: ${i.message}`)
        .join('; ')}`,
      'schema',
    );
  }
  return parsed.data;
}

export async function runStructured<T>(opts: RunOptions<T>): Promise<T> {
  const tools = opts.tools ?? [];

  const model = opts.model ?? (opts.task ? modelFor(opts.task) : MODEL);
  const effort = opts.effort ?? (opts.task ? effortFor(opts.task) : EFFORT);

  // OpenAI models route to the OpenAI API instead of the Claude Agent SDK.
  if (isOpenAIModel(model)) {
    return runOpenAIStructured(opts, model, effort);
  }

  // A SOCKS proxy needs its local CONNECT bridge running before the CLI starts,
  // or the child would fall through to a direct connection.
  const configured = configuredProxy();
  let bridgeUrl: string | null = null;
  if (configured && parseSocks(configured)) {
    const bridge = await ensureSocksBridge(configured);
    if (!bridge) {
      throw new AgentError(
        `ROADMAP_PROXY is set to "${redactProxy(configured)}" but the SOCKS bridge could not start. ` +
          `Refusing to send Claude traffic directly.`,
        'unknown',
      );
    }
    bridgeUrl = bridge.url;
  }

  const response = query({
    prompt: opts.prompt,
    options: {
      model,
      effort,
      // Inherit this process's environment, then layer proxy + auth settings on
      // top — passing `env` replaces rather than merges, so omitting the spread
      // would strip PATH and HOME from the child and break the CLI's auth lookup.
      // authEnv() adds ANTHROPIC_API_KEY only when the user configured one;
      // otherwise the CLI falls back to the machine's Claude Code login.
      env: { ...process.env, ...proxyEnv(bridgeUrl), ...authEnv() },
      systemPrompt: opts.system,
      // Only pre-approved tools may run; everything else is denied without a
      // prompt. With tools: [] this is a pure text generation call.
      allowedTools: tools,
      permissionMode: 'dontAsk',
      settingSources: [],
      maxTurns: opts.maxTurns ?? (tools.length ? 40 : 4),
      outputFormat: { type: 'json_schema', schema: opts.schema },
      abortController: opts.signal ? abortControllerFrom(opts.signal) : undefined,
    },
  });

  let structured: unknown;
  let rawText = '';
  let lastCost: CallCost | null = null;
  let askedForUsage = false;

  try {
    for await (const message of response) {
      // Fire the usage control request on the first message, while the session
      // is definitely still open.
      if (!askedForUsage) {
        askedForUsage = true;
        await topUpUtilization(response as never);
      }

      if (message.type === 'rate_limit_event') {
        // The CLI reports plan utilization out-of-band; the queue reads this to
        // decide whether to keep starting new work.
        recordRateLimit(message.rate_limit_info);
      } else if (message.type === 'assistant') {
        for (const block of message.message.content) {
          if (block.type === 'tool_use') {
            opts.onProgress?.({
              type: 'tool',
              name: block.name,
              detail: describeTool(block.name, block.input),
            });
          }
        }
      } else if (message.type === 'result') {
        if (message.subtype !== 'success') {
          // `result` carries the CLI's own message (e.g. "You've hit your
          // session limit"), which is what tells a temporary limit apart from a
          // genuine auth failure.
          const detail = 'result' in message && message.result ? String(message.result) : '';
          if (isLimitMessage(detail)) {
            throw new AgentError(detail, 'limit');
          }
          throw new AgentError(
            `Claude ended without a result (${message.subtype})${detail ? `: ${detail}` : ''}. ` +
              `If this says the session is unauthenticated, run \`claude\` once in a terminal to log in.`,
            'auth',
          );
        }
        structured = message.structured_output;
        rawText = message.result;
        lastCost = {
          usd: message.total_cost_usd ?? 0,
          inputTokens: (message.usage?.input_tokens ?? 0)
            + (message.usage?.cache_read_input_tokens ?? 0)
            + (message.usage?.cache_creation_input_tokens ?? 0),
          outputTokens: message.usage?.output_tokens ?? 0,
          turns: message.num_turns ?? 0,
        };
      }
    }
  } catch (err) {
    if (err instanceof AgentError) throw err;
    const message = err instanceof Error ? err.message : String(err);
    throw new AgentError(
      `Claude Agent SDK failed: ${message}`,
      isLimitMessage(message) ? 'limit' : 'unknown',
    );
  }

  // The SDK populates structured_output when outputFormat is set, but fall back
  // to parsing the text result rather than failing outright.
  if (structured == null) {
    const fenced = rawText.match(/```(?:json)?\s*([\s\S]*?)```/);
    const candidate = (fenced ? fenced[1] : rawText).trim();
    if (!candidate) throw new AgentError('Claude returned an empty result.', 'refusal');
    try {
      structured = JSON.parse(candidate);
    } catch {
      throw new AgentError(
        `Claude did not return JSON. First 300 chars: ${candidate.slice(0, 300)}`,
        'schema',
      );
    }
  }

  if (lastCost) costStore.__roadmapAssistantLastCost = lastCost;

  const parsed = opts.validate.safeParse(structured);
  if (!parsed.success) {
    throw new AgentError(
      `Claude's output did not match the expected shape: ${parsed.error.issues
        .slice(0, 5)
        .map((i) => `${i.path.join('.')}: ${i.message}`)
        .join('; ')}`,
      'schema',
    );
  }
  return parsed.data;
}

function abortControllerFrom(signal: AbortSignal): AbortController {
  const ac = new AbortController();
  if (signal.aborted) ac.abort();
  else signal.addEventListener('abort', () => ac.abort(), { once: true });
  return ac;
}
