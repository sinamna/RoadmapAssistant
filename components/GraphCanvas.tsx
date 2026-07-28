'use client';

import { useCallback, useMemo, useRef } from 'react';
import {
  Background,
  BackgroundVariant,
  Controls,
  Handle,
  Position,
  ReactFlow,
  type Edge,
  type Node,
  type NodeProps,
  type OnInit,
} from '@xyflow/react';
import type { Edge as TopicEdge, Phase, TopicWithStatus } from '@/lib/types';
import { NODE_H, NODE_W, layoutGraph } from '@/lib/layout';
import { STATUS_META } from './status';

interface TopicNodeData extends Record<string, unknown> {
  topic: TopicWithStatus;
  onOpen: (id: string) => void;
}

function TopicNode({ data }: NodeProps<Node<TopicNodeData>>) {
  const { topic, onOpen } = data;
  const meta = STATUS_META[topic.status];
  const optional = topic.importance === 'optional';

  return (
    <button
      onClick={() => onOpen(topic.id)}
      style={{ width: NODE_W, height: NODE_H }}
      title={topic.blurb}
      className={`group flex items-center gap-2.5 rounded-lg border px-3 text-left transition-colors ${meta.ring} ${
        optional ? 'border-dashed bg-panel/60' : 'bg-panel'
      } hover:border-white/50`}
    >
      <Handle type="target" position={Position.Top} className="!h-1.5 !w-1.5 !border-0 !bg-edge" />
      <span className={`h-2 w-2 shrink-0 rounded-full ${meta.dot}`} />
      <span className="min-w-0 flex-1">
        <span
          className={`block truncate text-[13px] font-medium leading-tight ${
            topic.status === 'skip' ? 'text-muted line-through' : ''
          }`}
        >
          {topic.title}
        </span>
        <span className="mt-0.5 block text-[10px] uppercase tracking-wide text-muted">
          {topic.enrich_status === 'done'
            ? `${topic.resource_count} resources`
            : topic.enrich_status === 'failed'
              ? 'needs retry'
              : 'researching…'}
        </span>
      </span>
      <Handle
        type="source"
        position={Position.Bottom}
        className="!h-1.5 !w-1.5 !border-0 !bg-edge"
      />
    </button>
  );
}

const nodeTypes = { topic: TopicNode };

export default function GraphCanvas({
  topics,
  edges,
  phases,
  onOpen,
}: {
  topics: TopicWithStatus[];
  edges: TopicEdge[];
  phases: Phase[];
  onOpen: (id: string) => void;
}) {
  const { nodes, flowEdges, width } = useMemo(() => {
    const { positions, width } = layoutGraph(topics, edges, phases);

    const nodes: Node<TopicNodeData>[] = topics.map((t) => ({
      id: t.id,
      type: 'topic',
      position: positions.get(t.id) ?? { x: 0, y: 0 },
      data: { topic: t, onOpen },
      draggable: false,
    }));

    const optional = new Set(topics.filter((t) => t.importance === 'optional').map((t) => t.id));
    const flowEdges: Edge[] = edges.map((e) => ({
      id: `${e.from_topic_id}->${e.to_topic_id}`,
      source: e.from_topic_id,
      target: e.to_topic_id,
      type: 'smoothstep',
      animated: false,
      // Dashed when the edge leads into a side quest, matching roadmap.sh.
      style: optional.has(e.to_topic_id)
        ? { strokeDasharray: '5 4', stroke: '#3d4655' }
        : { stroke: '#3d4655' },
    }));

    return { nodes, flowEdges, width };
  }, [topics, edges, phases, onOpen]);

  // A 40-topic roadmap is far taller than the viewport. fitView would zoom out
  // until the labels are unreadable, so instead open at the top of the graph at
  // full zoom, horizontally centred, and let the user scroll down through it —
  // the way roadmap.sh reads.
  const onInit = useCallback<OnInit<Node<TopicNodeData>, Edge>>(
    (instance) => {
      const viewportWidth = wrapper.current?.clientWidth ?? width;
      instance.setViewport({ x: (viewportWidth - width) / 2, y: 24, zoom: 1 });
    },
    [width],
  );

  const wrapper = useRef<HTMLDivElement>(null);

  return (
    <div
      ref={wrapper}
      className="h-[calc(100vh-13rem)] overflow-hidden rounded-xl border border-edge bg-ink"
    >
      <ReactFlow
        nodes={nodes}
        edges={flowEdges}
        nodeTypes={nodeTypes}
        onInit={onInit}
        minZoom={0.15}
        maxZoom={1.5}
        nodesConnectable={false}
        proOptions={{ hideAttribution: true }}
      >
        <Background variant={BackgroundVariant.Dots} gap={22} size={1} color="#222831" />
        <Controls showInteractive={false} position="bottom-right" />
      </ReactFlow>
    </div>
  );
}
