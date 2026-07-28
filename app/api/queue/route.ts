import { configuredProxy } from '@/lib/agent/client';
import { ensureSocksBridge, parseSocks } from '@/lib/socks-bridge';
import { queueStatus } from '@/lib/queue';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Live worker state: what's being researched, plan usage, and how Claude traffic
 * is routed.
 *
 * Starting the SOCKS bridge here (not just on the first agent call) means the
 * status banner can honestly say "proxied" as soon as the page loads, instead of
 * reporting a pending bridge until research happens to begin.
 */
export async function GET() {
  const proxy = configuredProxy();
  if (proxy && parseSocks(proxy)) await ensureSocksBridge(proxy);

  return Response.json(queueStatus(), { headers: { 'cache-control': 'no-store' } });
}
