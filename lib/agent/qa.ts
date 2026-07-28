import { z } from 'zod';
import { runStructured, type ProgressEvent } from './client.ts';

/**
 * Answers a follow-up question about a topic the learner is reading.
 *
 * Cheap by design: Sonnet, no web tools, and the lesson is already in the prompt
 * so there's nothing to look up. This is the "ask a clarifying question without
 * leaving the page" feature — high perceived value, a few cents a call.
 */

export const qaSchema = z.object({ answer_md: z.string().min(1) });
export type QA = z.infer<typeof qaSchema>;

const jsonSchema: Record<string, unknown> = {
  type: 'object',
  additionalProperties: false,
  required: ['answer_md'],
  properties: {
    answer_md: {
      type: 'string',
      description:
        'The answer in GitHub-flavoured Markdown. Use a ```mermaid block if a small diagram genuinely helps, and fenced code for code. No preamble.',
    },
  },
};

const SYSTEM = `You answer a learner's follow-up question while they read a lesson on one topic.

You are given the lesson they are reading and any earlier questions in this thread. Answer THIS question directly and concretely.

- Assume they read the lesson — build on it, don't repeat it. If they seem to have misunderstood part of it, correct that specifically.
- Stay on the topic. If the question wanders far off, answer the reasonable core and say what's out of scope in a sentence.
- Prefer a worked example, a small diagram (\`\`\`mermaid), or a code snippet over abstract prose when it lands the point faster.
- Be direct and short. A good answer is two or three tight paragraphs, not an essay. No "great question", no filler.
- If the honest answer is "it depends", say what it depends on and give the rule of thumb.`;

export interface QAContext {
  topicTitle: string;
  lessonOrGuide: string;
  /** Prior turns, oldest first, so the thread has memory. */
  history: { question: string; answer: string }[];
  question: string;
}

export function answerQuestion(
  ctx: QAContext,
  onProgress?: (e: ProgressEvent) => void,
  signal?: AbortSignal,
): Promise<QA> {
  const thread = ctx.history.length
    ? '\n\nEarlier in this thread:\n' +
      ctx.history.map((h, i) => `Q${i + 1}: ${h.question}\nA${i + 1}: ${h.answer}`).join('\n\n')
    : '';

  const prompt = `Topic: ${ctx.topicTitle}

The lesson they are reading:
${ctx.lessonOrGuide.slice(0, 14000)}
${thread}

Their question: ${ctx.question}`;

  return runStructured({
    task: 'qa',
    prompt,
    system: SYSTEM,
    schema: jsonSchema,
    validate: qaSchema,
    tools: [],
    maxTurns: 3,
    onProgress,
    signal,
  });
}
