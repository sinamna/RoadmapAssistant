import type { TopicStatus } from '@/lib/types';

/** Shared status vocabulary so the graph, list and drawer never drift apart. */
export const STATUS_META: Record<
  TopicStatus,
  { label: string; dot: string; ring: string; text: string }
> = {
  todo: { label: 'To do', dot: 'bg-edge', ring: 'border-edge', text: 'text-muted' },
  learning: {
    label: 'Learning',
    dot: 'bg-learning',
    ring: 'border-learning/70',
    text: 'text-learning',
  },
  done: { label: 'Done', dot: 'bg-done', ring: 'border-done/70', text: 'text-done' },
  skip: { label: 'Skipped', dot: 'bg-optional', ring: 'border-edge', text: 'text-optional' },
};

export const STATUS_ORDER: TopicStatus[] = ['todo', 'learning', 'done', 'skip'];

export const RESOURCE_ICON: Record<string, string> = {
  video: '▶',
  article: '✎',
  docs: '❏',
  course: '◈',
  paper: '⌘',
  repo: '⑂',
};
