import { getRoadmapExport } from '@/lib/queries';
import { buildZip, toAnki, toMarkdown, toObsidian } from '@/lib/export';

export const runtime = 'nodejs';

/**
 * Exports a roadmap. `?format=markdown|obsidian|anki`.
 *
 * - markdown  → one .md document
 * - obsidian  → a .zip vault (index + one linked note per topic)
 * - anki      → a tab-separated .txt for Anki's File → Import
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const format = new URL(req.url).searchParams.get('format') ?? 'markdown';

  const data = getRoadmapExport(id);
  if (!data) return Response.json({ error: 'Not found' }, { status: 404 });

  const safe = data.title.replace(/[\\/:*?"<>|]/g, '-');

  if (format === 'obsidian') {
    const zip = buildZip(toObsidian(data));
    return new Response(new Uint8Array(zip), {
      headers: {
        'content-type': 'application/zip',
        'content-disposition': `attachment; filename="${safe} (Obsidian).zip"`,
      },
    });
  }

  if (format === 'anki') {
    return new Response(toAnki(data), {
      headers: {
        'content-type': 'text/plain; charset=utf-8',
        'content-disposition': `attachment; filename="${safe} (Anki).txt"`,
      },
    });
  }

  return new Response(toMarkdown(data), {
    headers: {
      'content-type': 'text/markdown; charset=utf-8',
      'content-disposition': `attachment; filename="${safe}.md"`,
    },
  });
}
