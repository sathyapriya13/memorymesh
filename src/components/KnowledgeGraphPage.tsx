import React, { useEffect, useState, useCallback, useMemo } from 'react';
import {
  ReactFlow,
  Background,
  BackgroundVariant,
  Controls,
  MiniMap,
  Handle,
  Position,
  type Node,
  type Edge,
  type NodeProps,
  MarkerType,
} from '@xyflow/react';
import {
  Filter,
  RotateCcw,
  Box,
  Database,
  FileCheck,
  AlertTriangle,
  Clock,
  Layers,
  Calendar,
} from 'lucide-react';
import { api } from '../api/client';
import type {
  GraphEdgeRecord,
  GraphNodeRecord,
  GraphNodeType,
  GraphRelationType,
} from '../types/memory';

interface KnowledgeGraphPageProps {
  refreshTrigger: number;
}

const ALL_NODE_TYPES: GraphNodeType[] = ['Entity', 'Memory', 'Source', 'Context', 'Event'];
const ALL_RELATION_TYPES: GraphRelationType[] = [
  'HAS_MEMORY',
  'SUPERSEDES',
  'CONTRADICTS',
  'SUPPORTED_BY',
  'DERIVED_FROM',
  'DEPENDS_ON',
  'VALID_DURING',
];

const EDGE_COLORS: Record<string, string> = {
  SUPERSEDES: '#3B82F6',
  CONTRADICTS: '#F43F5E',
  HAS_MEMORY: '#64748B',
  SUPPORTED_BY: '#10B981',
  VALID_DURING: '#8B5CF6',
  DERIVED_FROM: '#06B6D4',
  DEPENDS_ON: '#F59E0B',
};

interface CustomNodeData extends Record<string, unknown> {
  raw: GraphNodeRecord;
  isDisputed: boolean;
  isHistorical: boolean;
  isSelected: boolean;
  dimmed: boolean;
}

const GraphNodeCard: React.FC<NodeProps<Node<CustomNodeData>>> = ({ data }) => {
  const { raw, isDisputed, isHistorical, isSelected, dimmed } = data;

  const badgeMeta = (() => {
    if (isDisputed) {
      return {
        tag: 'Contradiction',
        accent: 'border-rose-500/60 dark:border-rose-500/60',
        glow: 'shadow-[0_0_20px_rgba(244,63,94,0.22)]',
        icon: <AlertTriangle className="w-3.5 h-3.5 text-rose-500" />,
        tagColor: 'text-rose-600 dark:text-rose-400',
      };
    }
    if (isHistorical) {
      return {
        tag: 'Superseded',
        accent: 'border-dashed border-slate-400/70 dark:border-slate-600',
        glow: '',
        icon: <Clock className="w-3.5 h-3.5 text-slate-400" />,
        tagColor: 'text-slate-500 dark:text-slate-400',
      };
    }
    switch (raw.node_type) {
      case 'Entity':
        return {
          tag: 'Entity',
          accent: 'border-blue-500/50 dark:border-blue-500/50',
          glow: 'shadow-[0_0_18px_rgba(59,130,246,0.16)]',
          icon: <Box className="w-3.5 h-3.5 text-blue-500" />,
          tagColor: 'text-blue-600 dark:text-blue-400',
        };
      case 'Source':
        return {
          tag: 'Source',
          accent: 'border-emerald-500/45 dark:border-emerald-500/45',
          glow: '',
          icon: <FileCheck className="w-3.5 h-3.5 text-emerald-500" />,
          tagColor: 'text-emerald-600 dark:text-emerald-400',
        };
      case 'Context':
        return {
          tag: 'Context',
          accent: 'border-violet-500/45 dark:border-violet-500/45',
          glow: '',
          icon: <Layers className="w-3.5 h-3.5 text-violet-500" />,
          tagColor: 'text-violet-600 dark:text-violet-400',
        };
      case 'Event':
        return {
          tag: 'Event',
          accent: 'border-amber-500/45 dark:border-amber-500/45',
          glow: '',
          icon: <Calendar className="w-3.5 h-3.5 text-amber-500" />,
          tagColor: 'text-amber-600 dark:text-amber-400',
        };
      default:
        return {
          tag: 'Active Memory',
          accent: 'border-slate-300 dark:border-white/[0.14]',
          glow: '',
          icon: <Database className="w-3.5 h-3.5 text-blue-400" />,
          tagColor: 'text-slate-500 dark:text-slate-400',
        };
    }
  })();

  return (
    <div
      className={`w-[238px] rounded-xl border px-3.5 py-2.5 bg-white dark:bg-[#11141C] transition-all duration-150 ${badgeMeta.accent} ${badgeMeta.glow} ${
        isSelected
          ? 'ring-2 ring-blue-500 shadow-[0_0_28px_rgba(59,130,246,0.35)]'
          : ''
      } ${dimmed ? 'opacity-20' : isHistorical ? 'opacity-75' : 'opacity-100'}`}
    >
      <Handle
        type="target"
        position={Position.Left}
        className="!w-1.5 !h-1.5 !bg-slate-400 dark:!bg-slate-500 !border-none"
      />
      <div className="flex items-center justify-between gap-2 mb-1">
        <span className={`inline-flex items-center gap-1.5 text-[10px] font-mono font-medium ${badgeMeta.tagColor}`}>
          {badgeMeta.icon}
          {badgeMeta.tag}
        </span>
        {typeof raw.properties.context === 'string' && (
          <span className="text-[10px] font-mono text-slate-400 dark:text-slate-500 truncate max-w-[85px]">
            {raw.properties.context}
          </span>
        )}
      </div>
      <div className="text-xs font-medium text-slate-900 dark:text-slate-100 truncate leading-snug">
        {raw.label}
      </div>
      <Handle
        type="source"
        position={Position.Right}
        className="!w-1.5 !h-1.5 !bg-slate-400 dark:!bg-slate-500 !border-none"
      />
    </div>
  );
};

const NODE_TYPES = { memoryNode: GraphNodeCard };

export const KnowledgeGraphPage: React.FC<KnowledgeGraphPageProps> = ({ refreshTrigger }) => {
  const [entityFilter, setEntityFilter] = useState('');
  const [visibleNodeTypes, setVisibleNodeTypes] = useState<Set<GraphNodeType>>(
    () => new Set(ALL_NODE_TYPES)
  );
  const [relationFilter, setRelationFilter] = useState<string>('ALL');
  const [rawNodes, setRawNodes] = useState<GraphNodeRecord[]>([]);
  const [rawEdges, setRawEdges] = useState<GraphEdgeRecord[]>([]);
  const [selectedNode, setSelectedNode] = useState<GraphNodeRecord | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isDark, setIsDark] = useState(() =>
    typeof document !== 'undefined' ? document.documentElement.classList.contains('dark') : true
  );

  useEffect(() => {
    const observer = new MutationObserver(() => {
      setIsDark(document.documentElement.classList.contains('dark'));
    });
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    return () => observer.disconnect();
  }, []);

  const loadGraph = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.getGraph(entityFilter || undefined);
      setRawNodes(res.nodes);
      setRawEdges(res.edges);
      setSelectedNode((prev) =>
        prev ? res.nodes.find((n) => n.node_id === prev.node_id) ?? null : null
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load knowledge graph');
    } finally {
      setLoading(false);
    }
  }, [entityFilter]);

  useEffect(() => {
    loadGraph();
  }, [loadGraph, refreshTrigger]);

  const toggleNodeType = (type: GraphNodeType) => {
    setVisibleNodeTypes((prev) => {
      const next = new Set(prev);
      if (next.has(type)) {
        if (next.size > 1) next.delete(type);
      } else {
        next.add(type);
      }
      return next;
    });
  };

  const filteredRawNodes = useMemo(
    () => rawNodes.filter((n) => visibleNodeTypes.has(n.node_type)),
    [rawNodes, visibleNodeTypes]
  );

  const visibleNodeIdSet = useMemo(
    () => new Set(filteredRawNodes.map((n) => n.node_id)),
    [filteredRawNodes]
  );

  const filteredRawEdges = useMemo(
    () =>
      rawEdges.filter(
        (e) =>
          visibleNodeIdSet.has(e.source_node_id) &&
          visibleNodeIdSet.has(e.target_node_id) &&
          (relationFilter === 'ALL' || e.relation_type === relationFilter)
      ),
    [rawEdges, visibleNodeIdSet, relationFilter]
  );

  const highlightedIds = useMemo(() => {
    if (!selectedNode) return null;
    const neighbors = new Set<string>([selectedNode.node_id]);
    const edges = new Set<string>();
    for (const e of filteredRawEdges) {
      if (e.source_node_id === selectedNode.node_id) {
        neighbors.add(e.target_node_id);
        edges.add(e.edge_id);
      } else if (e.target_node_id === selectedNode.node_id) {
        neighbors.add(e.source_node_id);
        edges.add(e.edge_id);
      }
    }
    return { neighbors, edges };
  }, [selectedNode, filteredRawEdges]);

  const { flowNodes, flowEdges } = useMemo(() => {
    const columnOrder: Record<string, number> = {
      Entity: 0,
      Memory: 1,
      Context: 2,
      Source: 2,
      Event: 3,
    };
    const rowCounters: Record<number, number> = { 0: 0, 1: 0, 2: 0, 3: 0 };

    const nodes: Node<CustomNodeData>[] = filteredRawNodes.map((n) => {
      const col = columnOrder[n.node_type] ?? 1;
      const row = rowCounters[col] ?? 0;
      rowCounters[col] = row + 1;

      const status = String(n.properties.memory_status ?? '');
      const isHistorical = status === 'HISTORICAL';
      const isDisputed = status === 'DISPUTED' || status === 'PENDING_VERIFICATION';
      const isSelected = selectedNode?.node_id === n.node_id;
      const dimmed = highlightedIds ? !highlightedIds.neighbors.has(n.node_id) : false;

      return {
        id: n.node_id,
        type: 'memoryNode',
        position: { x: col * 320 + 40, y: row * 102 + 32 },
        data: {
          raw: n,
          isDisputed,
          isHistorical,
          isSelected,
          dimmed,
        },
      };
    });

    const edges: Edge[] = filteredRawEdges.map((e) => {
      const color = EDGE_COLORS[e.relation_type] ?? '#64748B';
      const isHighlighted = highlightedIds ? highlightedIds.edges.has(e.edge_id) : true;
      const isGlowing =
        e.relation_type === 'CONTRADICTS' ||
        e.relation_type === 'SUPERSEDES' ||
        (Boolean(highlightedIds) && isHighlighted);

      return {
        id: e.edge_id,
        source: e.source_node_id,
        target: e.target_node_id,
        label: e.relation_type,
        animated: e.relation_type === 'CONTRADICTS' && isHighlighted,
        style: {
          stroke: color,
          strokeWidth: isHighlighted && highlightedIds ? 2.4 : e.relation_type === 'SUPERSEDES' ? 2 : 1.4,
          opacity: highlightedIds ? (isHighlighted ? 1 : 0.12) : 0.85,
          filter: isGlowing && isHighlighted ? 'url(#mm-edge-glow)' : undefined,
        },
        labelStyle: {
          fontSize: 10,
          fill: color,
          fontFamily: 'JetBrains Mono, monospace',
          opacity: highlightedIds ? (isHighlighted ? 1 : 0.12) : 0.9,
        },
        labelBgStyle: {
          fill: isDark ? '#090B10' : '#f8fafc',
          fillOpacity: 0.9,
        },
        markerEnd: {
          type: MarkerType.ArrowClosed,
          color,
        },
      };
    });

    return { flowNodes: nodes, flowEdges: edges };
  }, [filteredRawNodes, filteredRawEdges, isDark, selectedNode, highlightedIds]);

  const connectedEdges = useMemo(() => {
    if (!selectedNode) return [];
    return filteredRawEdges.filter(
      (e) =>
        e.source_node_id === selectedNode.node_id ||
        e.target_node_id === selectedNode.node_id
    );
  }, [selectedNode, filteredRawEdges]);

  return (
    <div className="space-y-4">
      {/* Header & Graph Controls */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-950 dark:text-white">
            Knowledge Graph
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Interactive topology of entities, active & superseded memories, sources, and contradictions
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            type="text"
            value={entityFilter}
            onChange={(e) => setEntityFilter(e.target.value)}
            placeholder="Filter by entity..."
            aria-label="Filter subgraph by entity"
            className="w-48 px-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#11141C] text-slate-900 dark:text-slate-100 focus:outline-none focus:border-blue-500/70"
          />
          {['', 'Server A', 'Gateway Service', 'Project Atlas'].map((preset) => (
            <button
              key={preset || 'all'}
              type="button"
              onClick={() => setEntityFilter(preset)}
              className={`px-2.5 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
                entityFilter === preset
                  ? 'border-blue-500/60 bg-blue-50 dark:bg-blue-500/12 text-blue-700 dark:text-blue-300'
                  : 'border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#11141C] text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              {preset || 'Full Graph'}
            </button>
          ))}
        </div>
      </div>

      {/* Node & Relationship Filter Strip */}
      <div className="rounded-xl border border-slate-200 dark:border-white/[0.07] bg-white dark:bg-[#11141C] px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400 mr-1">
            <Filter className="w-3.5 h-3.5" />
            Layers:
          </span>
          {ALL_NODE_TYPES.map((type) => {
            const active = visibleNodeTypes.has(type);
            return (
              <button
                key={type}
                type="button"
                onClick={() => toggleNodeType(type)}
                className={`px-2.5 py-1 rounded-md border text-xs font-medium transition-all ${
                  active
                    ? 'border-slate-300 dark:border-white/[0.12] bg-slate-100 dark:bg-[#191E2A] text-slate-900 dark:text-white'
                    : 'border-transparent text-slate-400 dark:text-slate-600 hover:text-slate-600 dark:hover:text-slate-400'
                }`}
              >
                {type}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-3">
          <select
            value={relationFilter}
            onChange={(e) => setRelationFilter(e.target.value)}
            aria-label="Filter by relationship type"
            className="px-2.5 py-1 text-xs rounded-lg border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#090B10] text-slate-800 dark:text-slate-200 font-mono"
          >
            <option value="ALL">All Edges</option>
            {ALL_RELATION_TYPES.map((rel) => (
              <option key={rel} value={rel}>
                {rel}
              </option>
            ))}
          </select>

          <span className="text-xs font-mono text-slate-500 dark:text-slate-400 tabular-nums">
            {filteredRawNodes.length} nodes · {filteredRawEdges.length} edges
          </span>

          {selectedNode && (
            <button
              type="button"
              onClick={() => setSelectedNode(null)}
              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-lg border border-slate-200 dark:border-white/[0.09] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/[0.04]"
            >
              <RotateCcw className="w-3 h-3" />
              Reset Focus
            </button>
          )}
        </div>
      </div>

      {error && (
        <div className="rounded-lg border border-rose-200 dark:border-rose-500/30 bg-rose-50 dark:bg-rose-500/10 px-4 py-3 text-xs text-rose-700 dark:text-rose-300">
          {error}
        </div>
      )}

      {/* Large Immersive Graph + Clean Right Inspector */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-stretch">
        <div className="xl:col-span-9 h-[calc(100vh-15rem)] min-h-[580px] rounded-xl border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#090B10] overflow-hidden relative shadow-[inset_0_0_80px_rgba(59,130,246,0.03)]">
          {loading ? (
            <div className="h-full w-full flex items-center justify-center text-xs text-slate-500">
              Loading knowledge graph...
            </div>
          ) : (
            <ReactFlow
              nodes={flowNodes}
              edges={flowEdges}
              nodeTypes={NODE_TYPES}
              fitView
              onPaneClick={() => setSelectedNode(null)}
              onNodeClick={(_evt, node) => {
                const found = rawNodes.find((n) => n.node_id === node.id) ?? null;
                setSelectedNode(found);
              }}
            >
              {/* SVG Glow Filter for SUPERSEDES, CONTRADICTS, and Focused Edges */}
              <svg style={{ position: 'absolute', width: 0, height: 0 }}>
                <defs>
                  <filter id="mm-edge-glow" x="-30%" y="-30%" width="160%" height="160%">
                    <feGaussianBlur stdDeviation="2.5" result="blur" />
                    <feMerge>
                      <feMergeNode in="blur" />
                      <feMergeNode in="SourceGraphic" />
                    </feMerge>
                  </filter>
                </defs>
              </svg>
              <Background
                variant={BackgroundVariant.Dots}
                gap={20}
                size={1}
                color={isDark ? 'rgba(255,255,255,0.09)' : '#cbd5e1'}
              />
              <Controls />
              <MiniMap
                nodeColor={(node) => {
                  const data = node.data as CustomNodeData | undefined;
                  if (data?.isDisputed) return '#F43F5E';
                  if (data?.isHistorical) return '#64748B';
                  const type = data?.raw?.node_type;
                  if (type === 'Entity') return '#3B82F6';
                  if (type === 'Source') return '#10B981';
                  if (type === 'Context') return '#8B5CF6';
                  return '#94A3B8';
                }}
              />
            </ReactFlow>
          )}
        </div>

        {/* Clean Right-Side Inspector Panel */}
        <aside className="xl:col-span-3 rounded-xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#11141C] p-5 space-y-4 overflow-y-auto h-[calc(100vh-15rem)] min-h-[580px]">
          <div className="border-b border-slate-200 dark:border-white/[0.06] pb-3">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
              Node Inspector
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Click any node to isolate its neighborhood and metadata
            </p>
          </div>

          {selectedNode ? (
            <div className="space-y-4 text-xs">
              <div>
                <div className="font-mono text-[11px] text-blue-600 dark:text-blue-400 break-all">
                  {selectedNode.node_type} · {selectedNode.node_id}
                </div>
                <div className="text-sm font-semibold text-slate-900 dark:text-white mt-1 leading-snug">
                  {selectedNode.label}
                </div>
              </div>

              <div className="space-y-2 pt-3 border-t border-slate-200 dark:border-white/[0.06]">
                <div className="font-medium text-slate-700 dark:text-slate-300">Metadata</div>
                <dl className="space-y-1.5">
                  {Object.entries(selectedNode.properties).map(([k, v]) => (
                    <div key={k} className="flex justify-between gap-2">
                      <dt className="font-mono text-slate-500 dark:text-slate-400">{k}</dt>
                      <dd className="font-mono text-slate-900 dark:text-slate-100 text-right break-all">
                        {v === null || v === undefined ? 'null' : String(v)}
                      </dd>
                    </div>
                  ))}
                </dl>
              </div>

              <div className="space-y-2 pt-3 border-t border-slate-200 dark:border-white/[0.06]">
                <div className="font-medium text-slate-700 dark:text-slate-300">
                  Connected Edges ({connectedEdges.length})
                </div>
                <div className="space-y-1.5">
                  {connectedEdges.map((edge) => {
                    const neighborId =
                      edge.source_node_id === selectedNode.node_id
                        ? edge.target_node_id
                        : edge.source_node_id;
                    const neighbor = rawNodes.find((n) => n.node_id === neighborId);
                    return (
                      <button
                        key={edge.edge_id}
                        type="button"
                        onClick={() => neighbor && setSelectedNode(neighbor)}
                        className="w-full text-left p-2.5 rounded-lg bg-slate-50 dark:bg-[#090B10] border border-slate-200 dark:border-white/[0.07] hover:border-blue-500/50 transition-colors font-mono text-[11px]"
                      >
                        <div
                          className="font-semibold"
                          style={{ color: EDGE_COLORS[edge.relation_type] ?? '#3B82F6' }}
                        >
                          {edge.relation_type}
                        </div>
                        <div className="text-slate-700 dark:text-slate-300 truncate mt-0.5">
                          {neighbor ? neighbor.label : neighborId}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          ) : (
            <div className="space-y-5 text-xs text-slate-500 dark:text-slate-400">
              <div className="space-y-2">
                <div className="font-medium text-slate-700 dark:text-slate-300">
                  Node Distinctions
                </div>
                <div className="space-y-2">
                  <div className="flex items-center gap-2.5">
                    <Box className="w-3.5 h-3.5 text-blue-500 shrink-0" />
                    <span>Entities (Servers, Services, Projects)</span>
                  </div>
                  <div className="flex items-center gap-2.5">
                    <Database className="w-3.5 h-3.5 text-blue-400 shrink-0" />
                    <span>Active Memories</span>
                  </div>
                  <div className="flex items-center gap-2.5">
                    <Clock className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    <span>Superseded Memories (dashed)</span>
                  </div>
                  <div className="flex items-center gap-2.5">
                    <AlertTriangle className="w-3.5 h-3.5 text-rose-500 shrink-0" />
                    <span>Contradictions & Disputed Claims</span>
                  </div>
                  <div className="flex items-center gap-2.5">
                    <FileCheck className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                    <span>Verified & Unverified Sources</span>
                  </div>
                </div>
              </div>

              <div className="pt-3 border-t border-slate-200 dark:border-white/[0.06] space-y-1.5">
                <div className="font-medium text-slate-700 dark:text-slate-300">
                  Edge Semantics
                </div>
                {ALL_RELATION_TYPES.map((rel) => (
                  <div key={rel} className="flex items-center gap-2 font-mono text-[11px]">
                    <span
                      className="w-3 h-0.5 shrink-0 rounded-full"
                      style={{ backgroundColor: EDGE_COLORS[rel] }}
                    />
                    <span className="text-slate-600 dark:text-slate-300">{rel}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </aside>
      </div>
    </div>
  );
};
