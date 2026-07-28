import { z } from 'zod';
import { runStructured, type ProgressEvent } from './client.ts';

/**
 * Stage B — per-topic enrichment.
 *
 * This one gets WebSearch/WebFetch, which is the whole point: resource links
 * have to come from real search results, not from the model's memory of what a
 * plausible URL looks like. It is slow (a minute or two per topic) by design and
 * always runs in the background queue.
 */

const RESOURCE_KINDS = ['video', 'article', 'docs', 'course', 'paper', 'repo'] as const;

export const enrichmentSchema = z.object({
  guide_md: z.string().min(1),
  resources: z
    .array(
      z.object({
        kind: z.enum(RESOURCE_KINDS),
        title: z.string().min(1),
        url: z.string().url(),
        source: z.string().default(''),
        duration_min: z.number().int().positive().nullable().default(null),
        why: z.string().default(''),
      }),
    )
    .default([]),
  flashcards: z
    .array(z.object({ front: z.string().min(1), back: z.string().min(1) }))
    .default([]),
  quiz: z
    .array(
      z.object({
        question: z.string().min(1),
        choices: z.array(z.string().min(1)).min(2),
        answer_idx: z.number().int().min(0),
        explanation: z.string().default(''),
      }),
    )
    .default([]),
});

export type Enrichment = z.infer<typeof enrichmentSchema>;

const jsonSchema: Record<string, unknown> = {
  type: 'object',
  additionalProperties: false,
  required: ['guide_md', 'resources', 'flashcards', 'quiz'],
  properties: {
    guide_md: {
      type: 'string',
      description:
        'Markdown study guide for this topic: what it is, why it matters, the key ideas to understand, common misconceptions, and how to know you have learned it. 300-600 words. Use ## headings and lists. No top-level # title.',
    },
    resources: {
      type: 'array',
      minItems: 4,
      maxItems: 8,
      description: 'Real, currently-reachable links found via web search. Never invent a URL.',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['kind', 'title', 'url', 'source', 'duration_min', 'why'],
        properties: {
          kind: { type: 'string', enum: [...RESOURCE_KINDS] },
          title: { type: 'string', description: 'The actual title of the page or video.' },
          url: { type: 'string', description: 'Exact URL as it appeared in search results.' },
          source: { type: 'string', description: 'Site or author, e.g. "3Blue1Brown", "PyTorch docs".' },
          duration_min: {
            type: ['integer', 'null'],
            description: 'Watch/read time in minutes if known, else null.',
          },
          why: { type: 'string', description: 'One sentence: what this specific resource gives you.' },
        },
      },
    },
    flashcards: {
      type: 'array',
      minItems: 5,
      maxItems: 10,
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['front', 'back'],
        properties: {
          front: { type: 'string', description: 'A question or prompt. One idea only.' },
          back: { type: 'string', description: 'The answer, 1-3 sentences.' },
        },
      },
    },
    quiz: {
      type: 'array',
      minItems: 4,
      maxItems: 6,
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['question', 'choices', 'answer_idx', 'explanation'],
        properties: {
          question: { type: 'string' },
          choices: { type: 'array', minItems: 3, maxItems: 4, items: { type: 'string' } },
          answer_idx: { type: 'integer', description: '0-based index into choices.' },
          explanation: { type: 'string', description: 'Why that answer is right.' },
        },
      },
    },
  },
};

const SYSTEM = `You research one topic in a learning roadmap and produce study material for it.

RESOURCES — this is the part that must not be faked:
- Use WebSearch to find resources. Search two or three times with different phrasings.
- Only output URLs that appeared verbatim in your search results. If you are recalling a URL from memory rather than seeing it in results, leave it out.
- Never output a search-results page, a homepage stand-in, or a guessed video ID. A YouTube link must be a specific video you saw in results.
- If a result looks promising but you are unsure it is the right page, WebFetch it and check before including it.
- Prefer primary sources (official docs, the paper, the library's own guide) and well-known teachers over SEO listicles and "top 10" roundups.
- Aim for a mix: at least one video and one piece of official documentation where they exist, plus articles/papers/repos as appropriate.
- Prefer recent material for fast-moving tooling; timeless explanations are fine for fundamentals.
- SOURCE DIVERSITY: at most 2 resources from any single domain, and at least 4 distinct domains overall. A vendor's own learning centre is a fine source but must not dominate the list — if three of your picks are from one company, go search again for independent material.
- Skip Medium/Substack/dev.to posts unless the author is a recognised authority on this specific topic and no primary source covers it. A personal blog post restating the docs is worth less than the docs.

GUIDE — write for someone about to sit down and learn this. Explain the ideas, not just a reading order. Say what commonly trips people up and what "you've got it" looks like.

FLASHCARDS AND QUIZ — test understanding, not trivia. A good card makes the learner retrieve a concept or reason about a tradeoff. Avoid questions answerable by pattern-matching the wording. Quiz distractors should be plausible mistakes a learner would actually make.`;

export interface EnrichContext {
  roadmapTitle: string;
  phaseTitle: string;
  topicTitle: string;
  blurb: string;
}

export function enrichTopic(
  ctx: EnrichContext,
  onProgress?: (e: ProgressEvent) => void,
  signal?: AbortSignal,
): Promise<Enrichment> {
  const prompt = `Roadmap: ${ctx.roadmapTitle}
Phase: ${ctx.phaseTitle}
Topic: ${ctx.topicTitle}
Scope: ${ctx.blurb || '(none given)'}

Research this topic and produce the guide, resources, flashcards, and quiz.`;

  return runStructured({
    task: 'enrich',
    prompt,
    system: SYSTEM,
    schema: jsonSchema,
    validate: enrichmentSchema,
    tools: ['WebSearch', 'WebFetch'],
    maxTurns: 40,
    onProgress,
    signal,
  });
}

/** Drops quiz items whose answer_idx points outside choices — cheap guard against a bad index. */
export function sanitize(e: Enrichment): Enrichment {
  return { ...e, quiz: e.quiz.filter((q) => q.answer_idx < q.choices.length) };
}
