import dagre from 'dagre';
import type { Edge as GraphEdge, Phase, TopicWithStatus } from './types.ts';

export const NODE_W = 210;
export const NODE_H = 56;

export interface Positioned {
  id: string;
  x: number;
  y: number;
}

/**
 * Top-to-bottom dagre layout over the prerequisite graph.
 *
 * Phase order is enforced with invisible ranking edges from each phase's last
 * topic to the next phase's first topic. Without them dagre is free to hoist an
 * unconstrained later-phase topic up beside phase 1, which reads as wrong even
 * though the prerequisite edges are technically satisfied.
 */
export function layoutGraph(
  topics: TopicWithStatus[],
  edges: GraphEdge[],
  phases: Phase[],
): { positions: Map<string, Positioned>; width: number; height: number } {
  const g = new dagre.graphlib.Graph();
  g.setGraph({ rankdir: 'TB', nodesep: 28, ranksep: 60, marginx: 40, marginy: 40 });
  g.setDefaultEdgeLabel(() => ({}));

  for (const t of topics) g.setNode(t.id, { width: NODE_W, height: NODE_H });

  const known = new Set(topics.map((t) => t.id));
  for (const e of edges) {
    if (known.has(e.from_topic_id) && known.has(e.to_topic_id)) {
      g.setEdge(e.from_topic_id, e.to_topic_id);
    }
  }

  const byPhase = phases.map((p) => topics.filter((t) => t.phase_id === p.id));
  for (let i = 0; i < byPhase.length - 1; i++) {
    const from = byPhase[i].at(-1);
    const to = byPhase[i + 1][0];
    if (from && to) g.setEdge(from.id, to.id, { weight: 0 });
  }

  dagre.layout(g);

  const positions = new Map<string, Positioned>();
  let width = 0;
  let height = 0;
  for (const t of topics) {
    const n = g.node(t.id);
    if (!n) continue;
    // dagre reports centers; React Flow wants top-left.
    positions.set(t.id, { id: t.id, x: n.x - NODE_W / 2, y: n.y - NODE_H / 2 });
    width = Math.max(width, n.x + NODE_W);
    height = Math.max(height, n.y + NODE_H);
  }

  return { positions, width, height };
}
