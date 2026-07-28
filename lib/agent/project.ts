import { z } from 'zod';
import { runStructured, type ProgressEvent } from './client.ts';

/**
 * Designs the hands-on build that closes out a phase.
 *
 * No web tools: this is design work over topics the model can already see, so
 * it returns in well under a minute — unlike topic enrichment, which has to go
 * out and find real links.
 */

export const projectSchema = z.object({
  title: z.string().min(1),
  pitch: z.string().default(''),
  brief_md: z.string().min(1),
  est_hours: z.number().positive().nullable().default(null),
  stretch: z.string().default(''),
  tasks: z
    .array(z.object({ text: z.string().min(1), hint: z.string().default('') }))
    .min(1),
});

export type Project = z.infer<typeof projectSchema>;

const jsonSchema: Record<string, unknown> = {
  type: 'object',
  additionalProperties: false,
  required: ['title', 'pitch', 'brief_md', 'est_hours', 'stretch', 'tasks'],
  properties: {
    title: { type: 'string', description: 'Name of the thing being built, e.g. "Query-log analyser".' },
    pitch: {
      type: 'string',
      description: 'One sentence: what you will have working when this is done.',
    },
    brief_md: {
      type: 'string',
      description:
        'Markdown brief: what to build, the constraints that make it exercise this phase, and a short "done when…" list of observable outcomes. 150-300 words. Use ## headings. No top-level # title.',
    },
    est_hours: { type: ['number', 'null'], description: 'Rough hours for someone who just finished the phase.' },
    stretch: { type: 'string', description: 'One optional extension once the core works.' },
    tasks: {
      type: 'array',
      minItems: 4,
      maxItems: 8,
      description: 'Ordered checklist. Each item is one sitting of work with a visible result.',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['text', 'hint'],
        properties: {
          text: {
            type: 'string',
            description: 'Imperative, concrete, checkable. "Ingest 1k docs and store embeddings", not "set up retrieval".',
          },
          hint: {
            type: 'string',
            description: 'One sentence of guidance or a gotcha. May be empty.',
          },
        },
      },
    },
  },
};

const SYSTEM = `You design the practice project that ends a phase of a learning roadmap.

The point is to convert reading into doing. A good project here:

- Exercises most of the phase's topics together, because integrating them is where understanding actually forms. If a topic in the phase isn't touched, that's a signal the project is too narrow.
- Is small enough to finish. Prefer one honest end-to-end slice over an ambitious system that gets abandoned half-built.
- Produces something observable — output you can look at, a measurement, a passing test. "Understand X" is not a deliverable; "chart showing recall@10 for three chunk sizes" is.
- Uses the learner's own machine and free tooling. No paid services, no cluster, no dataset that takes a day to obtain. If real data is needed, say how to get a small sample quickly.
- Is specific to this phase, not generic. Do not produce "build a todo app" filler.

The checklist is the plan: ordered steps, each one sitting of work, each ending somewhere you could stop and still have made progress. Write the steps so someone can tell without judgement whether they are finished.

Scope the estimate honestly for someone who has just learned this material and will be slower than you expect.`;

export interface ProjectContext {
  roadmapTitle: string;
  roadmapSummary: string;
  phaseTitle: string;
  phaseSummary: string;
  topics: { title: string; blurb: string }[];
  /** Titles of earlier phases, so the project can build on them without re-teaching. */
  earlierPhases: string[];
}

export function generateProject(
  ctx: ProjectContext,
  onProgress?: (e: ProgressEvent) => void,
  signal?: AbortSignal,
): Promise<Project> {
  const topics = ctx.topics.map((t) => `- ${t.title}${t.blurb ? ` — ${t.blurb}` : ''}`).join('\n');
  const earlier = ctx.earlierPhases.length
    ? `\nAlready covered in earlier phases (assume these, don't re-teach): ${ctx.earlierPhases.join('; ')}`
    : '\nThis is the first phase — assume no prior knowledge from this roadmap.';

  const prompt = `Roadmap: ${ctx.roadmapTitle}
${ctx.roadmapSummary}

Phase: ${ctx.phaseTitle}
${ctx.phaseSummary}

Topics in this phase:
${topics}
${earlier}

Design the practice project that closes out this phase.`;

  return runStructured({
    task: 'project',
    prompt,
    system: SYSTEM,
    schema: jsonSchema,
    validate: projectSchema,
    tools: [],
    maxTurns: 4,
    onProgress,
    signal,
  });
}
