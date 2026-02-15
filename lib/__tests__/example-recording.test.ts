import { describe, expect, it } from "vitest";

import { buildSimulatedGeneratedWorkflow, buildSimulatedRecordingPayload } from "@/lib/example-recording";
import { buildWorkflowSteps, detectToolsFromProcess } from "@/lib/process-presenter";

describe("buildSimulatedRecordingPayload", () => {
  it("produces a code-contract recording with semantic actions and tool coverage", () => {
    const payload = buildSimulatedRecordingPayload(new Date("2026-02-15T18:00:00.000Z"));

    expect(payload.video).toBeNull();
    expect(payload.trace?.rawEvents.length).toBeGreaterThan(0);
    expect(payload.trace?.semanticActions.length).toBe(3);

    // Pass empty toolkits array — no Composio API in tests.
    // Falls back to host-based tool detection from URLs.
    const tools = detectToolsFromProcess(payload, []);
    expect(Array.isArray(tools)).toBe(true);
    expect(tools.length).toBeGreaterThan(0);

    const steps = buildWorkflowSteps(payload);
    expect(steps).toHaveLength(3);
    expect(steps[0]?.description).toContain("invoice overdue");
  });
});

describe("buildSimulatedGeneratedWorkflow", () => {
  it("provides generated nodes with stable tool IDs for logo rendering", () => {
    const generated = buildSimulatedGeneratedWorkflow(
      new Date("2026-02-15T18:00:00.000Z")
    );

    expect(generated.status).toBe("ready");
    expect(generated.nodes).toHaveLength(3);
    expect(generated.nodes[0]?.toolId).toBe("gmail");
    expect(generated.nodes[1]?.toolId).toBe("slack");
    expect(generated.nodes[2]?.toolId).toBe("notion");
    expect(generated.unresolvedVariables).toHaveLength(0);
  });
});
