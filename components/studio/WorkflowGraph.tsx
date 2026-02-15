"use client";

import { useCallback, useEffect, useRef } from "react";
import {
  ReactFlow,
  Background,
  Controls,
  MiniMap,
  Panel,
  useNodesState,
  useEdgesState,
  useReactFlow,
  type Node,
  type Edge,
  type NodeChange,
  type OnNodesChange,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { nodeTypes } from "./nodes/nodeTypes";
import type { StepData } from "./WorkflowStudio";

type WorkflowGraphProps = {
  steps: StepData[];
  workflowId: string;
  graphEdges?: Array<{
    id: string;
    source: string;
    target: string;
    label?: string;
    kind?: string;
  }>;
};

function getStorageKey(workflowId: string) {
  return `snappier.graph-positions.${workflowId}`;
}

function loadPositions(workflowId: string): Record<string, { x: number; y: number }> {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(getStorageKey(workflowId));
    return raw ? (JSON.parse(raw) as Record<string, { x: number; y: number }>) : {};
  } catch {
    return {};
  }
}

function savePositions(workflowId: string, nodes: Node[]) {
  if (typeof window === "undefined") return;
  const positions: Record<string, { x: number; y: number }> = {};
  for (const node of nodes) {
    positions[node.id] = node.position;
  }
  window.localStorage.setItem(getStorageKey(workflowId), JSON.stringify(positions));
}

function buildNodes(steps: StepData[], saved: Record<string, { x: number; y: number }>): Node[] {
  return steps.map((step, i) => ({
    id: step.id,
    type: "workflowNode",
    position: saved[step.id] ?? { x: 200, y: i * 120 + 20 },
    data: {
      kind: step.kind,
      description: step.description,
      index: i,
      toolId: step.toolId ?? null,
      toolLogo: step.toolLogo ?? null,
      nodeType: step.nodeType ?? "action",
    },
  }));
}

function styleForEdgeKind(kind?: string) {
  switch (kind) {
    case "true":
      return { stroke: "#16A34A", strokeWidth: 2 };
    case "false":
      return { stroke: "#DC2626", strokeWidth: 2 };
    case "loop_body":
      return { stroke: "#2563EB", strokeWidth: 2.5 };
    case "loop_next":
      return { stroke: "#2563EB", strokeWidth: 2, strokeDasharray: "6 4" };
    case "loop_done":
      return { stroke: "#57534E", strokeWidth: 2 };
    case "error":
      return { stroke: "#DC2626", strokeWidth: 2, strokeDasharray: "4 3" };
    default:
      return { stroke: "#D6D3D1", strokeWidth: 2 };
  }
}

function buildEdges(
  steps: StepData[],
  graphEdges?: Array<{ id: string; source: string; target: string; label?: string; kind?: string }>
): Edge[] {
  if (Array.isArray(graphEdges) && graphEdges.length > 0) {
    return graphEdges.map((edge) => ({
      id: edge.id,
      source: edge.source,
      target: edge.target,
      label: edge.label,
      animated: edge.kind === "loop_next",
      style: styleForEdgeKind(edge.kind),
    }));
  }

  return steps.slice(1).map((step, i) => ({
    id: `e-${steps[i].id}-${step.id}`,
    source: steps[i].id,
    target: step.id,
    style: { stroke: "#D6D3D1", strokeWidth: 2 },
  }));
}

function ResetButton({ onReset }: { onReset: () => void }) {
  const { fitView } = useReactFlow();
  return (
    <Panel position="top-right">
      <button
        onClick={() => {
          onReset();
          setTimeout(() => fitView({ duration: 300 }), 50);
        }}
        style={{
          background: "#fff",
          border: "1px solid #D6D3D1",
          borderRadius: 6,
          padding: "5px 10px",
          fontSize: 12,
          color: "#57534E",
          cursor: "pointer",
        }}
      >
        Reset layout
      </button>
    </Panel>
  );
}

export function WorkflowGraph({ steps, workflowId, graphEdges }: WorkflowGraphProps) {
  const savedPositions = useRef(loadPositions(workflowId));
  const [nodes, setNodes, onNodesChange] = useNodesState(
    buildNodes(steps, savedPositions.current)
  );
  const [edges, setEdges] = useEdgesState(buildEdges(steps, graphEdges));

  // Sync nodes/edges when steps change (new steps added, etc.)
  const prevStepIds = useRef<string>("");
  useEffect(() => {
    const stepIds = steps.map((s) => s.id).join(",");
    if (stepIds === prevStepIds.current) return;
    prevStepIds.current = stepIds;

    // Merge: keep existing positions for nodes that still exist
    const currentPositions: Record<string, { x: number; y: number }> = {};
    for (const node of nodes) {
      currentPositions[node.id] = node.position;
    }
    const merged = { ...savedPositions.current, ...currentPositions };

    setNodes(buildNodes(steps, merged));
    setEdges(buildEdges(steps, graphEdges));
  }, [steps, graphEdges]); // eslint-disable-line react-hooks/exhaustive-deps

  // Persist positions on drag end
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const handleNodesChange: OnNodesChange = useCallback(
    (changes: NodeChange[]) => {
      onNodesChange(changes);

      // Debounced save after position changes
      const hasDrag = changes.some((c) => c.type === "position" && c.dragging === false);
      if (hasDrag) {
        if (saveTimer.current) clearTimeout(saveTimer.current);
        saveTimer.current = setTimeout(() => {
          setNodes((current) => {
            savePositions(workflowId, current);
            return current;
          });
        }, 300);
      }
    },
    [onNodesChange, workflowId, setNodes]
  );

  const handleReset = useCallback(() => {
    const defaultNodes = buildNodes(steps, {});
    setNodes(defaultNodes);
    savePositions(workflowId, defaultNodes);
    savedPositions.current = {};
  }, [steps, workflowId, setNodes]);

  return (
    <div style={{ width: "100%", height: "100%" }}>
      <ReactFlow
        nodes={nodes}
        edges={edges}
        onNodesChange={handleNodesChange}
        nodeTypes={nodeTypes}
        fitView
        proOptions={{ hideAttribution: true }}
        nodesConnectable={false}
      >
        <Background color="#D6D3D1" gap={80} size={3} />
        <Controls position="bottom-right" />
        <ResetButton onReset={handleReset} />
        <MiniMap
          position="bottom-right"
          style={{ marginBottom: 50 }}
          nodeColor="#E86A33"
          maskColor="rgba(0, 0, 0, 0.05)"
        />
      </ReactFlow>
    </div>
  );
}
