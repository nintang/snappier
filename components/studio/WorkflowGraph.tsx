"use client";

import { ReactFlow, Background, Controls, MiniMap, type Node, type Edge } from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { nodeTypes } from "./nodes/nodeTypes";
import type { StepData } from "./WorkflowStudio";

type WorkflowGraphProps = {
  steps: StepData[];
};

function buildGraphElements(steps: StepData[]) {
  const nodes: Node[] = steps.map((step, i) => ({
    id: step.id,
    type: "workflowNode",
    position: { x: 200, y: i * 120 + 20 },
    data: { kind: step.kind, description: step.description, index: i },
  }));

  const edges: Edge[] = steps.slice(1).map((step, i) => ({
    id: `e-${steps[i].id}-${step.id}`,
    source: steps[i].id,
    target: step.id,
    style: { stroke: "#D6D3D1", strokeWidth: 2 },
  }));

  return { nodes, edges };
}

export function WorkflowGraph({ steps }: WorkflowGraphProps) {
  const { nodes, edges } = buildGraphElements(steps);

  return (
    <div style={{ width: "100%", height: "100%" }}>
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        fitView
        proOptions={{ hideAttribution: true }}
        nodesDraggable={false}
        nodesConnectable={false}
      >
        <Background color="#D6D3D1" gap={80} size={3} />
        <Controls position="bottom-right" showInteractive={false} />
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
