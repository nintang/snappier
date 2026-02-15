import type { ProcessPayload } from "@/lib/process-store";
import {
  buildRecordingTimestamps,
  buildWorkflowSteps,
  inferWorkflowName,
  type RecordingTimestamp,
  type WorkflowStep,
} from "@/lib/process-presenter";
import { detectToolsForProcess } from "@/lib/tools";

type ActionSummarySource = "ai_steps" | "semantic_actions" | "activities";

export type ActionSummaryModel = {
  source: ActionSummarySource;
  steps: WorkflowStep[];
  timestamps: RecordingTimestamp[];
};

export type GeneratedWorkflowNode = {
  id: string;
  type: "tool";
  title: string;
  description: string;
  toolId: string | null;
  actionId: string | null;
  defaults: Record<string, unknown>;
  requiredInputs: string[];
  unresolvedInputs: string[];
};

export type GeneratedWorkflowEdge = {
  id: string;
  source: string;
  target: string;
  label?: string;
};

export type GeneratedWorkflowVariable = {
  key: string;
  valueType: "string" | "number" | "boolean" | "object" | "array";
  required: boolean;
  source: "recording" | "tool_schema" | "default";
  defaultValue: unknown;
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
  const toolCandidates = (await detectToolsForProcess(payload)).map((tool) => tool.id);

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
      toolCandidates,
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
