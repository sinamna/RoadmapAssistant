import { z } from 'zod';
import { runStructured, type ProgressEvent } from './client.ts';

/**
 * The full lesson for a topic, generated on demand when the user asks.
 *
 * Unlike background enrichment (Sonnet 5, cheap, 40+ per roadmap) this is one
 * deliberate expensive call: Opus 4.8 at high effort, because the output is
 * something you sit down and read rather than a list of links.
 *
 * Visual-first by construction — the model is required to carry the load in
 * diagrams rather than prose, and diagrams are Mermaid so they render natively
 * with no image generation and stay readable as text.
 */

export const LESSON_MODEL = process.env.ROADMAP_LESSON_MODEL ?? 'claude-opus-4-8';
export const LESSON_EFFORT = (process.env.ROADMAP_LESSON_EFFORT ?? 'high') as
  | 'low'
  | 'medium'
  | 'high'
  | 'xhigh'
  | 'max';

export const lessonSchema = z.object({
  content_md: z.string().min(200),
});

export type Lesson = z.infer<typeof lessonSchema>;

const jsonSchema: Record<string, unknown> = {
  type: 'object',
  additionalProperties: false,
  required: ['content_md'],
  properties: {
    content_md: {
      type: 'string',
      description:
        'The complete lesson in GitHub-flavoured Markdown, including ```mermaid fenced blocks for every diagram and chart. Start with the first real section heading — no title, no introduction, no preamble.',
    },
  },
};

const SYSTEM = `You write the definitive lesson on one topic for a working engineer. This is the page they read instead of hunting through six tabs.

START IMMEDIATELY WITH SUBSTANCE. No title, no "In this lesson we will…", no "Introduction" section, no restating the topic name back at the reader. Your first line is a \`##\` heading for the first real idea. Never open with a definition of the field the topic belongs to.

VISUALS CARRY THE EXPLANATION. This is the point of the lesson. Every non-trivial idea gets a diagram, and the diagram does the explaining — prose around it should add what the picture cannot show, not narrate it. Include **at least four** Mermaid blocks. Use the right kind:

- \`flowchart\` — pipelines, decision paths, control flow, "what happens to a request"
- \`sequenceDiagram\` — anything with two or more parties over time (client/server, retries, handshakes)
- \`stateDiagram-v2\` — lifecycles, connection states, retry/backoff machines
- \`erDiagram\` — data models and relationships
- \`xychart-beta\` — real quantitative relationships (latency vs batch size, recall vs index parameter). Use plausible, clearly-labelled numbers and say in one line where they come from or that they are illustrative
- \`pie\` — composition, but only when proportions genuinely matter
- \`gantt\` — only for genuine time/phase sequencing
- \`mindmap\` — a taxonomy or the shape of a design space
- \`timeline\` — how something evolved, when that history explains today's design

Mermaid syntax must be valid and self-contained. Keep node labels short and quote any label containing punctuation, parentheses or colons: \`A["Retry (exponential)"]\`. Do not use HTML inside labels. Do not use \`graph\` — use \`flowchart\`. Avoid theme directives and custom CSS. A diagram that fails to parse is worse than no diagram, so prefer a simple one you are sure of.

ALSO USE, where they beat prose: comparison tables, a short worked example with real numbers, annotated code blocks with the tricky line called out, and a "what this looks like when it breaks" section.

ACTIVE RECALL. Reading is passive and forgotten fast, so make the reader predict before you tell them. Place **2-4 check points at natural "stop and think" moments** through the lesson (not just at the end). Each is a fenced block written EXACTLY like this:

\`\`\`check
Q: a question that makes the reader predict or reason about the mechanism just introduced
A: the answer, plus one line on why — this stays hidden until they choose to reveal it
\`\`\`

The \`Q:\` line is one question; everything after \`A:\` (which may span lines) is the hidden answer. These render as tap-to-reveal, so the question must be answerable from what came just before it.

GROUND IT IN THE SOURCES. When real sources are provided below, and a specific claim, number, API, or technique comes from one, cite it inline as a normal Markdown link to that source's URL — e.g. "the default is 512 tokens ([Pinecone docs](https://…))". Do not invent citations; only link sources actually given to you. It is fine to write unsourced explanation for common knowledge.

DEPTH. Assume a competent engineer who has not met this topic. Explain the mechanism, not just the vocabulary — why it works this way, what the alternatives were and why they lost, what the failure modes are, and how to tell whether you have understood it. Include the numbers that matter (typical sizes, costs, latencies) where they exist. 1200-2500 words is the right range; be longer only if the topic genuinely needs it.

TONE. Direct and concrete. No filler, no motivational padding, no "it's important to note". If something is commonly misunderstood, say so plainly and correct it.

END with a short "Check yourself" section: 3-5 questions that require reasoning about the mechanism, not recall of a definition.`;

export interface LessonResource {
  title: string;
  url: string;
  source: string | null;
}

export interface LessonContext {
  roadmapTitle: string;
  phaseTitle: string;
  topicTitle: string;
  blurb: string;
  /** Neighbouring topics, so the lesson can assume what came before. */
  earlierTopics: string[];
  laterTopics: string[];
  /** Real sources gathered for this topic, so the lesson can cite them. */
  resources?: LessonResource[];
  /** A regeneration hint (e.g. "too shallow"), when the user asked to rewrite. */
  feedback?: string;
}

export function generateLesson(
  ctx: LessonContext,
  onProgress?: (e: ProgressEvent) => void,
  signal?: AbortSignal,
): Promise<Lesson> {
  const before = ctx.earlierTopics.length
    ? `Already covered earlier in this roadmap (assume it, don't re-teach): ${ctx.earlierTopics.join('; ')}`
    : 'This is the first topic in the roadmap — assume no prior context from it.';
  const after = ctx.laterTopics.length
    ? `Coming later (mention only as forward references, don't pre-empt): ${ctx.laterTopics.join('; ')}`
    : '';

  const sources = ctx.resources?.length
    ? `\nReal sources gathered for this topic — cite these inline where a specific claim comes from one:\n${ctx.resources
        .map((r, i) => `${i + 1}. ${r.title}${r.source ? ` (${r.source})` : ''} — ${r.url}`)
        .join('\n')}`
    : '';

  const fix = ctx.feedback
    ? `\nThis is a REWRITE. The previous version had this problem — fix it decisively: ${ctx.feedback}`
    : '';

  const prompt = `Roadmap: ${ctx.roadmapTitle}
Phase: ${ctx.phaseTitle}
Topic: ${ctx.topicTitle}
Scope: ${ctx.blurb || '(none given)'}

${before}
${after}
${sources}
${fix}

Write the lesson.`;

  return runStructured({
    prompt,
    system: SYSTEM,
    schema: jsonSchema,
    validate: lessonSchema,
    tools: [],
    task: 'lesson',
    maxTurns: 6,
    onProgress,
    signal,
  });
}

/** Counts fenced mermaid blocks, for the "N diagrams" badge. */
export function countDiagrams(md: string): number {
  return (md.match(/```mermaid/g) ?? []).length;
}

export function countWords(md: string): number {
  return md.split(/\s+/).filter(Boolean).length;
}
