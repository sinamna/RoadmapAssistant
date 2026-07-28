import { getTodaySession } from '@/lib/queries';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** The daily session: due reviews, the next topic to learn, shaky topics, and a
 *  project nudge — assembled server-side so the app just renders it. */
export async function GET() {
  return Response.json(getTodaySession(), { headers: { 'cache-control': 'no-store' } });
}
