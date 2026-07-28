import { deflateRawSync } from 'node:zlib';
import type { RoadmapExport, ExportTopic } from './queries.ts';

/**
 * Roadmap export in three shapes: a single Markdown document, an Obsidian vault
 * (zip of linked notes), and an Anki import file. No third-party libraries — a
 * minimal ZIP writer is enough, and the Anki side uses the plain TSV import
 * format rather than a binary .apkg (see the note on that function).
 */

/* ------------------------------------------------------------- markdown */

function cardToMarkdown(c: ExportTopic['cards'][number]): string {
  const lines: string[] = [];
  if (c.context) lines.push(c.context);
  lines.push(`**Q (${c.kind}):** ${c.question}`);
  if (c.choices) {
    c.choices.forEach((choice, i) => {
      lines.push(`- ${i === c.answer_idx ? '**' : ''}${String.fromCharCode(65 + i)}. ${choice}${i === c.answer_idx ? ' ✓**' : ''}`);
    });
  }
  lines.push(`**A:** ${c.answer}`);
  return lines.join('\n');
}

function topicToMarkdown(t: ExportTopic, heading = '##'): string {
  const parts: string[] = [`${heading} ${t.title}`];
  if (t.blurb) parts.push(`_${t.blurb}_`);

  if (t.lesson_md) {
    parts.push(t.lesson_md);
  } else if (t.guide_md) {
    parts.push(t.guide_md);
  }

  if (t.resources.length) {
    parts.push(`${heading}# Resources`);
    parts.push(
      t.resources
        .map((r) => `- [${r.title}](${r.url})${r.source ? ` — ${r.source}` : ''}${r.why ? ` · ${r.why}` : ''}`)
        .join('\n'),
    );
  }

  if (t.cards.length) {
    parts.push(`${heading}# Review`);
    parts.push(t.cards.map(cardToMarkdown).join('\n\n'));
  }

  return parts.join('\n\n');
}

/** One self-contained Markdown document for the whole roadmap. */
export function toMarkdown(data: RoadmapExport): string {
  const out: string[] = [`# ${data.title}`];
  if (data.summary) out.push(`> ${data.summary}`);

  let currentPhase = -1;
  for (const t of data.topics) {
    if (t.phase_idx !== currentPhase) {
      currentPhase = t.phase_idx;
      out.push(`## ${String(t.phase_idx + 1).padStart(2, '0')} · ${t.phase_title}`);
    }
    out.push(topicToMarkdown(t, '###'));
  }

  return out.join('\n\n') + '\n';
}

/* --------------------------------------------------------------- obsidian */

const slugToFile = (t: ExportTopic) => `${String(t.phase_idx + 1).padStart(2, '0')} ${t.title}`.replace(/[\\/:*?"<>|]/g, '-');

/** An Obsidian vault: an index note plus one note per topic, wiki-linked. */
export function toObsidian(data: RoadmapExport): ZipEntry[] {
  const entries: ZipEntry[] = [];

  // Index note, grouped by phase with links.
  const index: string[] = [`# ${data.title}`];
  if (data.summary) index.push(`> ${data.summary}`);
  let phase = -1;
  for (const t of data.topics) {
    if (t.phase_idx !== phase) {
      phase = t.phase_idx;
      index.push(`\n## ${t.phase_title}`);
    }
    const check = t.status === 'done' ? 'x' : ' ';
    index.push(`- [${check}] [[${slugToFile(t)}]]${t.importance === 'optional' ? ' _(optional)_' : ''}`);
  }
  entries.push({ path: `${folderName(data.title)}/_index.md`, data: Buffer.from(index.join('\n')) });

  // One note per topic.
  for (const t of data.topics) {
    const front = [
      '---',
      `phase: "${t.phase_title}"`,
      `importance: ${t.importance}`,
      `status: ${t.status}`,
      'tags: [roadmap-assistant]',
      '---',
    ].join('\n');
    const body = topicToMarkdown(t, '##');
    entries.push({
      path: `${folderName(data.title)}/${slugToFile(t)}.md`,
      data: Buffer.from(`${front}\n\n${body}\n`),
    });
  }

  return entries;
}

const folderName = (title: string) => title.replace(/[\\/:*?"<>|]/g, '-');

/* ------------------------------------------------------------------ anki */

/**
 * Anki import file (tab-separated).
 *
 * A real `.apkg` is a zipped SQLite database with Anki's exact schema — brittle
 * to hand-build and easy to get subtly wrong. The TSV import Anki supports
 * natively is lossless for our needs: File → Import, set the field separator to
 * Tab, map Front/Back, and enable "Allow HTML". We emit HTML so code blocks,
 * choices and context survive. Each row is Front⇥Back⇥Tags.
 */
export function toAnki(data: RoadmapExport): string {
  const esc = (s: string) =>
    s
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/\t/g, ' ')
      .replace(/\r?\n/g, '<br>');

  const rows: string[] = ['#separator:tab', '#html:true', '#tags column:3'];

  for (const t of data.topics) {
    const tag = `RoadmapAssistant::${data.title.replace(/\s+/g, '_')}::${t.title.replace(/\s+/g, '_')}`;
    for (const c of t.cards) {
      let front = '';
      if (c.context) front += `<pre>${esc(c.context)}</pre>`;
      front += esc(c.question);
      if (c.choices) {
        front +=
          '<br><br>' +
          c.choices.map((ch, i) => `${String.fromCharCode(65 + i)}. ${esc(ch)}`).join('<br>');
      }

      let back = esc(c.answer);
      if (c.choices && c.answer_idx !== null) {
        back = `<b>${String.fromCharCode(65 + c.answer_idx)}.</b> ${back}`;
      }

      rows.push(`${front}\t${back}\t${tag}`);
    }
  }

  return rows.join('\n') + '\n';
}

/* --------------------------------------------------------- minimal zip */

export interface ZipEntry {
  path: string;
  data: Buffer;
}

// CRC-32, needed for each ZIP entry's header.
const crcTable = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/**
 * Builds a ZIP archive with DEFLATE compression. Enough of the spec for a vault
 * of text files — no zip64, no encryption, stored or deflated per entry.
 */
export function buildZip(entries: ZipEntry[]): Buffer {
  const chunks: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const name = Buffer.from(entry.path, 'utf8');
    const crc = crc32(entry.data);
    const compressed = deflateRawSync(entry.data);
    const useDeflate = compressed.length < entry.data.length;
    const body = useDeflate ? compressed : entry.data;
    const method = useDeflate ? 8 : 0;

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt16LE(0, 10); // time
    local.writeUInt16LE(0x21, 12); // date (arbitrary, valid)
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(entry.data.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);

    chunks.push(local, name, body);

    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(0, 8);
    cd.writeUInt16LE(method, 10);
    cd.writeUInt16LE(0, 12);
    cd.writeUInt16LE(0x21, 14);
    cd.writeUInt32LE(crc, 16);
    cd.writeUInt32LE(body.length, 20);
    cd.writeUInt32LE(entry.data.length, 24);
    cd.writeUInt16LE(name.length, 28);
    cd.writeUInt16LE(0, 30);
    cd.writeUInt16LE(0, 32);
    cd.writeUInt16LE(0, 34);
    cd.writeUInt16LE(0, 36);
    cd.writeUInt32LE(0, 38);
    cd.writeUInt32LE(offset, 42);
    central.push(cd, name);

    offset += local.length + name.length + body.length;
  }

  const cdSize = central.reduce((n, b) => n + b.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cdSize, 12);
  end.writeUInt32LE(offset, 16);

  return Buffer.concat([...chunks, ...central, end]);
}
