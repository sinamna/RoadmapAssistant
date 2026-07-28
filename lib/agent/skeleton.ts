import { z } from 'zod';
import { runStructured, type ProgressEvent } from './client.ts';

/**
 * Stage A — the roadmap skeleton.
 *
 * No web tools: this is a structure/curriculum-design call and should return in
 * well under a minute so the user gets a usable roadmap immediately. All the
 * slow web research happens per-topic in Stage B.
 */

const topicSchema = z.object({
  slug: z
    .string()
    .min(1)
    .transform((s) =>
      s
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, ''),
    ),
  title: z.string().min(1),
  blurb: z.string().default(''),
  importance: z.enum(['core', 'optional']).default('core'),
});

export const skeletonSchema = z.object({
  title: z.string().min(1),
  summary: z.string().default(''),
  phases: z
    .array(
      z.object({
        title: z.string().min(1),
        summary: z.string().default(''),
        topics: z.array(topicSchema).min(1),
      }),
    )
    .min(1),
  edges: z.array(z.tuple([z.string(), z.string()])).default([]),
});

export type Skeleton = z.infer<typeof skeletonSchema>;

/** JSON Schema handed to the model. Kept in sync with skeletonSchema above. */
const jsonSchema: Record<string, unknown> = {
  type: 'object',
  additionalProperties: false,
  required: ['title', 'summary', 'phases', 'edges'],
  properties: {
    title: { type: 'string', description: 'Short roadmap title, e.g. "AI Engineer"' },
    summary: { type: 'string', description: '1-2 sentences on who this roadmap is for.' },
    phases: {
      type: 'array',
      minItems: 3,
      maxItems: 8,
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['title', 'summary', 'topics'],
        properties: {
          title: { type: 'string', description: 'e.g. "Foundations", "Retrieval & RAG"' },
          summary: { type: 'string', description: 'One sentence on what this phase achieves.' },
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
                  description: 'Unique kebab-case id across the whole roadmap, e.g. "vector-databases".',
                },
                title: { type: 'string', description: 'Human-readable topic name.' },
                blurb: {
                  type: 'string',
                  description: 'One sentence: what this topic covers and why it matters here.',
                },
                importance: {
                  type: 'string',
                  enum: ['core', 'optional'],
                  description: '"core" = must learn, "optional" = nice-to-have side quest.',
                },
              },
            },
          },
        },
      },
    },
    edges: {
      type: 'array',
      description:
        'Prerequisite links as [fromSlug, toSlug] meaning "from" should be learned before "to". Both slugs must exist above.',
      items: { type: 'array', minItems: 2, maxItems: 2, items: { type: 'string' } },
    },
  },
};

const SYSTEM = `You design learning roadmaps in the style of roadmap.sh.

Given a description of what someone wants to learn, produce a phased curriculum:

- Order phases so each builds on the last. Name them for the capability gained, not "Phase 1".
- Topics are specific and learnable in one sitting to a few days. "Attention and self-attention" is a topic; "Deep learning" is a phase.
- Mark a topic "optional" when it is a worthwhile detour rather than something the next phase depends on. Most topics should be "core".
- Edges encode real prerequisites. Chain topics within a phase where order matters, and link the last topics of a phase to the first of the next. Do not create edges that skip across the whole roadmap, and never create a cycle.
- Aim for 20-40 topics total. Prefer depth on what actually matters for the stated goal over breadth that pads the list.
- Bias toward what a practitioner needs to ship real work, not academic completeness.

Every slug must be unique across the entire roadmap and must appear in the phases before it is used in edges.`;

export function generateSkeleton(
  description: string,
  onProgress?: (e: ProgressEvent) => void,
  signal?: AbortSignal,
): Promise<Skeleton> {
  return runStructured({
    task: 'skeleton',
    prompt: `Design a learning roadmap for this goal:\n\n${description}`,
    system: SYSTEM,
    schema: jsonSchema,
    validate: skeletonSchema,
    tools: [],
    onProgress,
    signal,
  });
}
