import { beforeEach, describe, expect, it, vi } from "vitest";

const mocked = vi.hoisted(() => ({
  auth: vi.fn(),
  getProcessResult: vi.fn(),
  getGeneratedWorkflowDraft: vi.fn(),
  saveGeneratedWorkflowDraft: vi.fn(),
  planGeneratedWorkflow: vi.fn(),
  buildWorkflowViewModel: vi.fn(),
  buildWorkflowViewModelWithGenerated: vi.fn(),
}));

vi.mock("@clerk/nextjs/server", () => ({
  auth: mocked.auth,
}));

vi.mock("@/lib/process-store", () => ({
  getProcessResult: mocked.getProcessResult,
}));

vi.mock("@/lib/generated-workflow-store", () => ({
  getGeneratedWorkflowDraft: mocked.getGeneratedWorkflowDraft,
  saveGeneratedWorkflowDraft: mocked.saveGeneratedWorkflowDraft,
}));

vi.mock("@/lib/workflow-planner", () => ({
  planGeneratedWorkflow: mocked.planGeneratedWorkflow,
}));

vi.mock("@/lib/workflow-model", () => ({
  buildWorkflowViewModel: mocked.buildWorkflowViewModel,
  buildWorkflowViewModelWithGenerated: mocked.buildWorkflowViewModelWithGenerated,
}));

import { POST } from "@/app/api/process/[id]/workflow-model/route";

describe("POST /api/process/:id/workflow-model", () => {
  beforeEach(() => {
    mocked.auth.mockReset();
    mocked.getProcessResult.mockReset();
    mocked.getGeneratedWorkflowDraft.mockReset();
    mocked.saveGeneratedWorkflowDraft.mockReset();
    mocked.planGeneratedWorkflow.mockReset();
    mocked.buildWorkflowViewModel.mockReset();
    mocked.buildWorkflowViewModelWithGenerated.mockReset();
  });

  it("returns 401 when unauthenticated", async () => {
    mocked.auth.mockResolvedValue({ userId: null });

    const response = await POST(
      new Request("http://localhost/api/process/p-1/workflow-model", { method: "POST" }),
      { params: Promise.resolve({ id: "p-1" }) }
    );

    expect(response.status).toBe(401);
  });

  it("passes authenticated user id into planner options", async () => {
    const payload = { note: "process payload" };
    const generatedWorkflow = { status: "ready", nodes: [], edges: [], unresolvedVariables: [] };
    const responseModel = { generatedWorkflow };

    mocked.auth.mockResolvedValue({ userId: "user_123" });
    mocked.getProcessResult.mockResolvedValue(payload);
    mocked.planGeneratedWorkflow.mockResolvedValue(generatedWorkflow);
    mocked.saveGeneratedWorkflowDraft.mockResolvedValue(undefined);
    mocked.buildWorkflowViewModelWithGenerated.mockReturnValue(responseModel);

    const response = await POST(
      new Request("http://localhost/api/process/p-1/workflow-model", { method: "POST" }),
      { params: Promise.resolve({ id: "p-1" }) }
    );

    expect(response.status).toBe(200);
    expect(mocked.planGeneratedWorkflow).toHaveBeenCalledWith({
      processId: "p-1",
      payload,
      entityId: "user_123",
    });
    expect(mocked.saveGeneratedWorkflowDraft).toHaveBeenCalledWith("p-1", generatedWorkflow);
  });
});
