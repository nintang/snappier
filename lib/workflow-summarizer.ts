import { buildWorkflowSteps } from "@/lib/process-presenter";
import type { AiWorkflowStep, ProcessPayload } from "@/lib/process-store";

function normalizeKind(value: string) {
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : "Action";
}

function normalizeTitle(step: { title?: string; kind: string }, index: number) {
  const title = step.title?.trim();
  if (title && title.length > 0) return title;
  return `${normalizeKind(step.kind)} ${index + 1}`;
}

function normalizeDescription(value: string) {
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : "Recorded action.";
}

export async function summarizeWorkflow(
  payload: ProcessPayload
): Promise<AiWorkflowStep[]> {
  if (payload.aiSteps && payload.aiSteps.length > 0) {
    return payload.aiSteps;
  }

  const sourceSteps = buildWorkflowSteps(payload, 20);
  if (sourceSteps.length === 0) return [];

  return sourceSteps.map((step, index) => ({
    kind: normalizeKind(step.kind),
    title: normalizeTitle(step, index),
    description: normalizeDescription(step.description),
    startMs: step.startMs,
    endMs: step.endMs,
    confidence: step.confidence,
    pageUrl: step.pageUrl,
    intent: step.intent,
    uiAction: step.uiAction,
    target: step.target,
    evidence: step.evidence,
  }));
}
