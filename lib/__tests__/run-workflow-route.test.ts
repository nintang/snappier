import { beforeEach, describe, expect, it, vi } from "vitest";

const mocked = vi.hoisted(() => ({
  auth: vi.fn(),
  getProcessResult: vi.fn(),
  buildWorkflowSteps: vi.fn(),
  inferSourceLabel: vi.fn(),
  inferWorkflowName: vi.fn(),
  createRun: vi.fn(),
  appendRunLog: vi.fn(),
  markRunCompleted: vi.fn(),
  getGeneratedWorkflowDraft: vi.fn(),
  start: vi.fn(),
}));

vi.mock("@clerk/nextjs/server", () => ({
  auth: mocked.auth,
}));

vi.mock("@/lib/process-store", () => ({
  getProcessResult: mocked.getProcessResult,
}));

vi.mock("@/lib/process-presenter", () => ({
  buildWorkflowSteps: mocked.buildWorkflowSteps,
  inferSourceLabel: mocked.inferSourceLabel,
  inferWorkflowName: mocked.inferWorkflowName,
}));

vi.mock("@/lib/run-store", () => ({
  createRun: mocked.createRun,
  appendRunLog: mocked.appendRunLog,
  markRunCompleted: mocked.markRunCompleted,
}));

vi.mock("@/lib/generated-workflow-store", () => ({
  getGeneratedWorkflowDraft: mocked.getGeneratedWorkflowDraft,
}));

vi.mock("workflow/api", () => ({
  start: mocked.start,
}));

vi.mock("@/workflows/execute-generated-workflow", () => ({
  executeGeneratedWorkflowRun: "executeGeneratedWorkflowRun",
}));

import { POST } from "@/app/api/run-workflow/route";

describe("POST /api/run-workflow", () => {
  beforeEach(() => {
    mocked.auth.mockReset();
    mocked.getProcessResult.mockReset();
    mocked.buildWorkflowSteps.mockReset();
    mocked.inferSourceLabel.mockReset();
    mocked.inferWorkflowName.mockReset();
    mocked.createRun.mockReset();
    mocked.appendRunLog.mockReset();
    mocked.markRunCompleted.mockReset();
    mocked.getGeneratedWorkflowDraft.mockReset();
    mocked.start.mockReset();
  });

  it("returns 401 when unauthenticated", async () => {
    mocked.auth.mockResolvedValue({ userId: null });

    const response = await POST(
      new Request("http://localhost/api/run-workflow", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ processId: "proc-1" }),
      })
    );

    expect(response.status).toBe(401);
  });

  it("passes authenticated user id into workflow execution entity", async () => {
    mocked.auth.mockResolvedValue({ userId: "user_123" });
    mocked.getProcessResult.mockResolvedValue({ note: "process" });
    mocked.buildWorkflowSteps.mockReturnValue([{ description: "step-1" }]);
    mocked.inferWorkflowName.mockReturnValue("Workflow 1");
    mocked.inferSourceLabel.mockReturnValue("browser");
    mocked.createRun.mockResolvedValue({
      id: "run_1",
      engine: "composio",
      status: "queued",
      createdAt: "2026-02-15T00:00:00.000Z",
    });
    mocked.appendRunLog.mockResolvedValue(null);
    mocked.markRunCompleted.mockResolvedValue(null);
    mocked.getGeneratedWorkflowDraft.mockResolvedValue({
      status: "ready",
      nodes: [{ id: "n1", nodeType: "action" }],
      edges: [],
      unresolvedVariables: [],
    });
    mocked.start.mockResolvedValue({ runId: "wf_run_1" });

    const response = await POST(
      new Request("http://localhost/api/run-workflow", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ processId: "proc-1" }),
      })
    );

    expect(response.status).toBe(200);
    expect(mocked.start).toHaveBeenCalledWith(
      "executeGeneratedWorkflowRun",
      [expect.objectContaining({ runId: "run_1", processId: "proc-1", entityId: "user_123" })]
    );
  });
});
