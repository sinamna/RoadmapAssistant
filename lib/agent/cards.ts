import { z } from 'zod';
import { runStructured, type ProgressEvent } from './client.ts';

/**
 * Review cards worth answering.
 *
 * The first version of these came out of the enrichment call as an afterthought
 * and produced thin definition-recall pairs — "What is X?" / "X is Y" — which
 * test whether you remember a sentence, not whether you understand a mechanism.
 * This is a dedicated call with much more demanding formats.
 *
 * No web tools: everything needed is in the topic and its guide, so this runs
 * in well under a minute.
 */

const CARD_KINDS = ['recall', 'scenario', 'predict', 'code', 'compare', 'diagnose'] as const;

export const cardsSchema = z.object({
  cards: z
    .array(
      z.object({
        kind: z.enum(CARD_KINDS),
        /** Optional setup shown above the question: a snippet, config, log line. */
        context: z.string().default(''),
        question: z.string().min(1),
        /** Multiple choice when present; otherwise a self-graded open question. */
        choices: z.array(z.string().min(1)).default([]),
        /** Indices of every correct choice. One = single-answer, 2+ = multi-select. */
        answer_idxs: z.array(z.number().int().min(0)).default([]),
        answer: z.string().min(1),
        why: z.string().default(''),
      }),
    )
    .min(6),
});

export type Cards = z.infer<typeof cardsSchema>;

const jsonSchema: Record<string, unknown> = {
  type: 'object',
  additionalProperties: false,
  required: ['cards'],
  properties: {
    cards: {
      type: 'array',
      minItems: 8,
      maxItems: 12,
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['kind', 'context', 'question', 'choices', 'answer_idxs', 'answer', 'why'],
        properties: {
          kind: {
            type: 'string',
            enum: [...CARD_KINDS],
            description:
              'recall = a fact worth knowing cold. scenario = a real situation to reason about. predict = what happens if X changes. code = read a snippet and say what it does or what is wrong. compare = when to choose A over B. diagnose = symptom given, find the cause.',
          },
          context: {
            type: 'string',
            description:
              'Optional setup shown above the question — a code snippet, config, log line, or metric. Use a fenced ```lang block for code. Empty string when the question needs no setup.',
          },
          question: { type: 'string', description: 'The question itself. May be several sentences.' },
          choices: {
            type: 'array',
            description:
              'Multiple-choice options (3-5). Use an EMPTY array for open questions the learner self-grades.',
            items: { type: 'string' },
          },
          answer_idxs: {
            type: 'array',
            items: { type: 'integer' },
            description:
              '0-based indices of ALL correct choices. Exactly one for a single-answer question; two or more for a "select all that apply" question (the learner must pick every correct option). EMPTY array for open questions.',
          },
          answer: {
            type: 'string',
            description:
              'The full answer, 2-5 sentences. For multiple choice this explains why the right option is right AND why the tempting wrong one is wrong.',
          },
          why: {
            type: 'string',
            description: 'One line on why this matters in practice. May be empty.',
          },
        },
      },
    },
  },
};

const SYSTEM = `You write spaced-repetition cards that are actually worth answering.

The failure mode to avoid, above all else: cards that test whether someone remembers a sentence. "What is a vector database?" / "A database that stores embeddings" teaches nothing — it can be answered by pattern-matching the wording and it will feel like progress while producing none.

Every card must require the learner to *do* something with the idea: apply it, predict from it, choose between options, or find a fault. Aim for the level of a good technical interview question, not a glossary entry.

MIX THE FORMATS. Across the set, include several of:

- **scenario** — a concrete situation with real numbers. "Your p99 is 8s with 200-token outputs. You cut the prompt from 8k to 4k tokens and p99 barely moves. What does that tell you?"
- **predict** — change one variable, what happens and why. Good for cause-and-effect.
- **code** — a snippet in \`context\`; ask what it does, what's wrong with it, or what it prints. Use realistic code, not toy code.
- **diagnose** — give a symptom (an error, a bad metric, a wrong output) and ask for the likely cause.
- **compare** — when would you choose A over B, and what would change your mind? Force a real tradeoff, not a preference.
- **recall** — allowed, but only for facts genuinely worth knowing cold (a threshold, a default, an ordering). Keep these a minority.

MULTIPLE CHOICE: distractors must be mistakes a real learner would actually make — a plausible-but-wrong mental model, an off-by-one in the reasoning, the right answer to a *different* question. Never pad with obviously silly options. If you cannot write good distractors, make it an open question instead (empty \`choices\`, empty \`answer_idxs\`).

SELECT-ALL-THAT-APPLY: include a few questions with **more than one correct option** — list every correct index in \`answer_idxs\`. These are excellent for testing real understanding ("Which of these are true of X?") because guessing is much harder. Word the question so it's clear multiple may apply. Most questions should still have a single correct answer; use multi-answer where it genuinely fits, not everywhere.

OPEN QUESTIONS are encouraged — roughly a third of the set. They're graded by the learner against your \`answer\`, so write the answer as the thing they should have said.

ANSWERS explain the mechanism, not just the verdict. State why the wrong-but-tempting option is tempting and where it breaks.

Use \`context\` freely for snippets, configs, logs and metrics — a card with something concrete to look at is almost always better than one without.`;

export interface CardsContext {
  roadmapTitle: string;
  phaseTitle: string;
  topicTitle: string;
  blurb: string;
  /** The topic's guide or lesson, so cards match what was actually taught. */
  material: string;
}

export function generateCards(
  ctx: CardsContext,
  onProgress?: (e: ProgressEvent) => void,
  signal?: AbortSignal,
): Promise<Cards> {
  const material = ctx.material
    ? `\nWhat this topic covered:\n${ctx.material.slice(0, 12000)}`
    : '';

  const prompt = `Roadmap: ${ctx.roadmapTitle}
Phase: ${ctx.phaseTitle}
Topic: ${ctx.topicTitle}
Scope: ${ctx.blurb || '(none given)'}
${material}

Write the review cards for this topic.`;

  return runStructured({
    task: 'cards',
    prompt,
    system: SYSTEM,
    schema: jsonSchema,
    validate: cardsSchema,
    tools: [],
    maxTurns: 4,
    onProgress,
    signal,
  });
}

/**
 * Cleans each card's answer indices and drops choice questions left with no
 * valid correct answer. Open questions (no choices) pass through untouched.
 */
export function sanitizeCards(c: Cards): Cards {
  const cards = [];
  for (const card of c.cards) {
    if (card.choices.length === 0) {
      cards.push({ ...card, answer_idxs: [] });
      continue;
    }
    // Keep only in-range, de-duplicated indices.
    const valid = [...new Set(card.answer_idxs.filter((i) => i >= 0 && i < card.choices.length))];
    if (valid.length === 0) continue; // a choice question with no correct answer is broken
    cards.push({ ...card, answer_idxs: valid });
  }
  return { cards };
}
