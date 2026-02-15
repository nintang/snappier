import { describe, expect, it } from "vitest";

import {
  createDefaultProcessAnalysisState,
  type ProcessPayload,
} from "@/lib/process-store";
import {
  buildActionSummaryModel,
  buildGeneratedWorkflowModel,
  buildWorkflowViewModel,
} from "@/lib/workflow-model";

function makeBasePayload(): ProcessPayload {
  return {
    sourceTabId: 1,
    startedAt: "2026-02-15T00:00:00.000Z",
    completedAt: "2026-02-15T00:01:00.000Z",
    note: "test",
    video: null,
    activities: [],
    aiSteps: null,
    analysis: createDefaultProcessAnalysisState({
      hasVideo: false,
      hasAiSteps: false,
      timestamp: "2026-02-15T00:01:00.000Z",
    }),
    trace: {
      version: "2.0",
      sessionId: "s-1",
      startedAt: "2026-02-15T00:00:00.000Z",
      completedAt: "2026-02-15T00:01:00.000Z",
      rawEvents: [],
      semanticActions: [],
      stats: {
        tabCount: 1,
        eventCount: 0,
        navigationCount: 0,
        keyboardCount: 0,
        domSummaryCount: 0,
      },
    },
  };
}

describe("workflow-model", () => {
  it("prefers ai steps as action summary source", () => {
    const payload = makeBasePayload();
    payload.aiSteps = [
      {
        kind: "Action",
        title: "Review inbox",
        description: "Reviewed inbox",
      },
    ];

    const model = buildActionSummaryModel(payload);
    expect(model.source).toBe("ai_steps");
    expect(model.steps.length).toBe(1);
  });

  it("falls back to semantic actions when ai steps are absent", () => {
    const payload = makeBasePayload();
    payload.trace = {
      ...payload.trace!,
      semanticActions: [
        {
          actionId: "a-1",
          startMs: 100,
          endMs: 150,
          tabId: 1,
          kind: "navigate",
          description: "Navigated to /dashboard",
          confidence: 0.9,
          url: "https://example.com/dashboard",
          area: "navigation",
          evidenceEventIds: ["evt-1"],
        },
      ],
    };

    const model = buildActionSummaryModel(payload);
    expect(model.source).toBe("semantic_actions");
    expect(model.steps[0]?.kind).toBe("Navigate");
  });

  it("returns not_configured generated workflow contract", async () => {
    const payload = makeBasePayload();
    payload.trace = {
      ...payload.trace!,
      deterministicPlan: {
        version: "1.0",
        generatedAt: "2026-02-15T00:01:00.000Z",
        tabIds: [1],
        steps: [{ stepId: "d1", type: "tab.activate", tabId: 1 }],
        unavailableReason: null,
      },
    };

    const generated = await buildGeneratedWorkflowModel(payload);
    expect(generated.status).toBe("not_configured");
    expect(generated.nodes).toHaveLength(0);
    expect(generated.edges).toHaveLength(0);
    expect(generated.metadata.deterministicPlanStepCount).toBe(1);
  });

  it("builds full workflow view model with split sections", async () => {
    const payload = makeBasePayload();
    const vm = await buildWorkflowViewModel("process-123", payload);

    expect(vm.processId).toBe("process-123");
    expect(vm.actionSummary).toBeDefined();
    expect(vm.generatedWorkflow).toBeDefined();
    expect(vm.generatedWorkflow.status).toBe("not_configured");
  });
});
