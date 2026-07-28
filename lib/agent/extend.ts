import { z } from 'zod';
import { runStructured, type ProgressEvent } from './client.ts';

/**
 * Extends an existing roadmap without touching what's already there.
 *
 * The model sees the current phases and topics and returns only *new* phases
 * and topics to append — so nothing already researched, marked done, or turned
 * into a lesson gets re-evaluated or thrown away. Persistence is append-only.
 */

const topicSchema = z.object({
  slug: z
    .string()
    .min(1)
    .transform((s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')),
  title: z.string().min(1),
  blurb: z.string().default(''),
  importance: z.enum(['core', 'optional']).default('core'),
});

export const extensionSchema = z.object({
  phases: z
    .array(
      z.object({
        title: z.string().min(1),
        summary: z.string().default(''),
        topics: z.array(topicSchema).min(1),
      }),
    )
    .min(1),
  /** Edges may reference existing topic slugs (to link the new work on) or new ones. */
  edges: z.array(z.tuple([z.string(), z.string()])).default([]),
});

export type Extension = z.infer<typeof extensionSchema>;

const jsonSchema: Record<string, unknown> = {
  type: 'object',
  additionalProperties: false,
  required: ['phases', 'edges'],
  properties: {
    phases: {
      type: 'array',
      minItems: 1,
      maxItems: 5,
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['title', 'summary', 'topics'],
        properties: {
          title: { type: 'string' },
          summary: { type: 'string', description: 'One sentence on what this phase adds.' },
          topics: {
            type: 'array',
            minItems: 2,
            maxItems: 10,
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['slug', 'title', 'blurb', 'importance'],
              properties: {
                slug: {
                  type: 'string',
                  description:
                    'Unique kebab-case id. Must NOT collide with any existing slug listed in the prompt.',
                },
                title: { type: 'string' },
                blurb: { type: 'string' },
                importance: { type: 'string', enum: ['core', 'optional'] },
              },
            },
          },
        },
      },
    },
    edges: {
      type: 'array',
      description:
        'Prerequisite links [fromSlug, toSlug]. To connect the new material to the existing roadmap, you MAY reference an existing slug as the "from". Both endpoints must exist (existing or newly added).',
      items: { type: 'array', minItems: 2, maxItems: 2, items: { type: 'string' } },
    },
  },
};

const SYSTEM = `You extend an existing learning roadmap. The learner already has the roadmap below and wants to go further in a direction they'll specify.

Return ONLY new phases and topics to append — never restate or revise existing ones. The existing roadmap is fixed; you are adding to the end (or branching off it).

- Assume everything already in the roadmap is known. Build on it; do not re-teach it.
- New slugs must be unique and must not clash with any existing slug (they're listed for you).
- Order new phases so they follow naturally from where the roadmap currently ends.
- Use edges to connect the new material to the existing roadmap: an edge from an existing topic's slug to a new topic's slug shows the prerequisite link. Also chain the new topics among themselves where order matters.
- Match the depth and style of the existing roadmap. Same "practitioner shipping real work" bias.
- Add what the extension goal actually needs — usually 1-3 new phases. Don't pad.`;

export interface ExtendContext {
  roadmapTitle: string;
  roadmapSummary: string;
  existingPhases: { title: string; topicSlugs: { slug: string; title: string }[] }[];
  /** What the learner wants to add. */
  goal: string;
}

export function generateExtension(
  ctx: ExtendContext,
  onProgress?: (e: ProgressEvent) => void,
  signal?: AbortSignal,
): Promise<Extension> {
  const existing = ctx.existingPhases
    .map(
      (p, i) =>
        `Phase ${i + 1}: ${p.title}\n` +
        p.topicSlugs.map((t) => `  - ${t.slug} (${t.title})`).join('\n'),
    )
    .join('\n\n');

  const prompt = `Roadmap: ${ctx.roadmapTitle}
${ctx.roadmapSummary}

EXISTING STRUCTURE (do not repeat any of this — these slugs are taken):
${existing}

The learner wants to extend it: ${ctx.goal}

Return the new phases and topics to append.`;

  return runStructured({
    task: 'extend',
    prompt,
    system: SYSTEM,
    schema: jsonSchema,
    validate: extensionSchema,
    tools: [],
    maxTurns: 4,
    onProgress,
    signal,
  });
}
