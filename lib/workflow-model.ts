import type { ProcessPayload } from "@/lib/process-store";
import {
  buildRecordingTimestamps,
  buildWorkflowSteps,
  inferWorkflowName,
  type RecordingTimestamp,
  type WorkflowStep,
} from "@/lib/process-presenter";

type ActionSummarySource = "ai_steps" | "semantic_actions" | "activities";

export type ActionSummaryModel = {
  source: ActionSummarySource;
  steps: WorkflowStep[];
  timestamps: RecordingTimestamp[];
};

export type GeneratedWorkflowNodeType =
  | "action"
  | "condition"
  | "loop_for_each"
  | "loop_while"
  | "transform"
  | "trigger"
  | "end";

export type GeneratedWorkflowEdgeKind =
  | "sequence"
  | "true"
  | "false"
  | "loop_body"
  | "loop_next"
  | "loop_done"
  | "error";

export type GeneratedWorkflowVariableScope = "workflow" | `node:${string}` | `loop:${string}`;

export type OutputBinding = {
  sourceField: string;
  targetNodeId: string;
  targetField: string;
};

export type GeneratedWorkflowNode = {
  id: string;
  type: "tool" | "control";
  nodeType: GeneratedWorkflowNodeType;
  title: string;
  description: string;
  toolId: string | null;
  toolLogo: string | null;
  actionId: string | null;
  defaults: Record<string, unknown>;
  requiredInputs: string[];
  unresolvedInputs: string[];
  outputBindings?: OutputBinding[];
  control?: {
    sourceExpression?: string | null;
    itemAlias?: string | null;
    conditionExpression?: string | null;
    maxIterations?: number | null;
  };
};

export type GeneratedWorkflowEdge = {
  id: string;
  source: string;
  target: string;
  label?: string;
  kind?: GeneratedWorkflowEdgeKind;
};

export type GeneratedWorkflowVariable = {
  key: string;
  valueType: "string" | "number" | "boolean" | "object" | "array";
  required: boolean;
  source: "recording" | "tool_schema" | "default" | "expression";
  scope?: GeneratedWorkflowVariableScope;
  defaultValue: unknown;
  expression?: string | null;
};

export type GeneratedWorkflowModel = {
  version: "1.0";
  engine: "composio-vercel-ai-sdk";
  status: "not_configured" | "draft" | "ready";
  generatedAt: string | null;
  nodes: GeneratedWorkflowNode[];
  edges: GeneratedWorkflowEdge[];
  variables: GeneratedWorkflowVariable[];
  unresolvedVariables: string[];
  metadata: {
    reason: string;
    deterministicPlanStepCount: number;
    semanticActionCount: number;
    toolCandidates: string[];
  };
};

export type WorkflowViewModel = {
  processId: string;
  workflowName: string;
  startedAt: string;
  completedAt: string;
  actionSummary: ActionSummaryModel;
  generatedWorkflow: GeneratedWorkflowModel;
};

export type GeneratedWorkflowValidationResult = {
  errors: string[];
  warnings: string[];
  unresolvedVariables: string[];
};

function hasNodeType(value: unknown): value is GeneratedWorkflowNodeType {
  return (
    value === "action" ||
    value === "condition" ||
    value === "loop_for_each" ||
    value === "loop_while" ||
    value === "transform" ||
    value === "trigger" ||
    value === "end"
  );
}

function normalizeNodeType(node: GeneratedWorkflowNode): GeneratedWorkflowNodeType {
  if (hasNodeType(node.nodeType)) return node.nodeType;
  return node.actionId ? "action" : "transform";
}

function normalizeEdgeKind(value: unknown): GeneratedWorkflowEdgeKind {
  if (
    value === "sequence" ||
    value === "true" ||
    value === "false" ||
    value === "loop_body" ||
    value === "loop_next" ||
    value === "loop_done" ||
    value === "error"
  ) {
    return value;
  }
  return "sequence";
}

export function validateGeneratedWorkflowModel(
  model: GeneratedWorkflowModel
): GeneratedWorkflowValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  const nodeIdSet = new Set<string>();

  for (const node of model.nodes) {
    if (!node.id) {
      errors.push("Node id is required.");
      continue;
    }
    if (nodeIdSet.has(node.id)) {
      errors.push(`Duplicate node id "${node.id}".`);
      continue;
    }
    nodeIdSet.add(node.id);
  }

  const outgoing = new Map<string, GeneratedWorkflowEdge[]>();
  for (const edge of model.edges) {
    if (!nodeIdSet.has(edge.source)) {
      errors.push(`Edge "${edge.id}" references unknown source "${edge.source}".`);
    }
    if (!nodeIdSet.has(edge.target)) {
      errors.push(`Edge "${edge.id}" references unknown target "${edge.target}".`);
    }

    const withKind = {
      ...edge,
      kind: normalizeEdgeKind(edge.kind),
    };
    const existing = outgoing.get(edge.source) ?? [];
    existing.push(withKind);
    outgoing.set(edge.source, existing);
  }

  for (const node of model.nodes) {
    const nodeType = normalizeNodeType(node);
    const outgoingEdges = outgoing.get(node.id) ?? [];

    if (nodeType === "condition") {
      const hasTrue = outgoingEdges.some((edge) => normalizeEdgeKind(edge.kind) === "true");
      const hasFalse = outgoingEdges.some((edge) => normalizeEdgeKind(edge.kind) === "false");
      if (!hasTrue || !hasFalse) {
        errors.push(`Condition node "${node.id}" requires both true and false branches.`);
      }
    }

    if (nodeType === "loop_for_each" || nodeType === "loop_while") {
      const hasBody = outgoingEdges.some((edge) => normalizeEdgeKind(edge.kind) === "loop_body");
      const hasDone = outgoingEdges.some((edge) => normalizeEdgeKind(edge.kind) === "loop_done");
      if (!hasBody || !hasDone) {
        errors.push(`Loop node "${node.id}" requires loop_body and loop_done edges.`);
      }
      if (nodeType === "loop_while" && !node.control?.conditionExpression) {
        warnings.push(`Loop node "${node.id}" has no condition expression.`);
      }
      if (nodeType === "loop_for_each" && !node.control?.sourceExpression) {
        warnings.push(`Loop node "${node.id}" has no source expression.`);
      }
    }
  }

  const unresolvedVariables = Array.from(
    new Set(
      model.nodes.flatMap((node) =>
        node.unresolvedInputs.map((input) => `${node.id}.${input}`)
      )
    )
  );

  return {
    errors,
    warnings,
    unresolvedVariables,
  };
}

function getActionSummarySource(payload: ProcessPayload): ActionSummarySource {
  if (payload.aiSteps && payload.aiSteps.length > 0) return "ai_steps";
  if (payload.trace?.semanticActions && payload.trace.semanticActions.length > 0) {
    return "semantic_actions";
  }
  return "activities";
}

export function buildActionSummaryModel(payload: ProcessPayload): ActionSummaryModel {
  const steps = buildWorkflowSteps(payload);
  const videoOffsetMs = payload.trace?.videoOffsetMs ?? 0;
  return {
    source: getActionSummarySource(payload),
    steps,
    timestamps: buildRecordingTimestamps(steps, steps.length, videoOffsetMs),
  };
}

export async function buildGeneratedWorkflowModel(payload: ProcessPayload): Promise<GeneratedWorkflowModel> {
  const deterministicPlanStepCount = payload.trace?.deterministicPlan?.steps.length ?? 0;
  const semanticActionCount = payload.trace?.semanticActions.length ?? 0;

  return {
    version: "1.0",
    engine: "composio-vercel-ai-sdk",
    status: "not_configured",
    generatedAt: null,
    nodes: [],
    edges: [],
    variables: [],
    unresolvedVariables: [],
    metadata: {
      reason: "Workflow generation planner is not configured yet.",
      deterministicPlanStepCount,
      semanticActionCount,
      toolCandidates: [],
    },
  };
}

export async function buildWorkflowViewModel(processId: string, payload: ProcessPayload): Promise<WorkflowViewModel> {
  return {
    processId,
    workflowName: inferWorkflowName(payload, `Workflow ${processId.slice(0, 8)}`),
    startedAt: payload.startedAt,
    completedAt: payload.completedAt,
    actionSummary: buildActionSummaryModel(payload),
    generatedWorkflow: await buildGeneratedWorkflowModel(payload),
  };
}

export function buildWorkflowViewModelWithGenerated(
  processId: string,
  payload: ProcessPayload,
  generatedWorkflow: GeneratedWorkflowModel
): WorkflowViewModel {
  return {
    processId,
    workflowName: inferWorkflowName(payload, `Workflow ${processId.slice(0, 8)}`),
    startedAt: payload.startedAt,
    completedAt: payload.completedAt,
    actionSummary: buildActionSummaryModel(payload),
    generatedWorkflow,
  };
}
