import { beforeEach, describe, expect, it, vi } from "vitest";

const mocked = vi.hoisted(() => ({
  auth: vi.fn(),
  ensureProcessAnalysisRunning: vi.fn(),
  deleteProcessResult: vi.fn(),
  deleteGeneratedWorkflowDraft: vi.fn(),
}));

vi.mock("@clerk/nextjs/server", () => {
  return {
    auth: mocked.auth,
  };
});

vi.mock("@/lib/process-analysis", () => {
  return {
    ensureProcessAnalysisRunning: mocked.ensureProcessAnalysisRunning,
  };
});

vi.mock("@/lib/process-store", () => {
  return {
    deleteProcessResult: mocked.deleteProcessResult,
  };
});

vi.mock("@/lib/generated-workflow-store", () => {
  return {
    deleteGeneratedWorkflowDraft: mocked.deleteGeneratedWorkflowDraft,
  };
});

import { DELETE, GET } from "@/app/api/process/[id]/route";

describe("GET /api/process/:id", () => {
  beforeEach(() => {
    mocked.auth.mockReset();
    mocked.ensureProcessAnalysisRunning.mockReset();
    mocked.deleteProcessResult.mockReset();
    mocked.deleteGeneratedWorkflowDraft.mockReset();
    mocked.auth.mockResolvedValue({ userId: "user_123" });
  });

  it("returns 404 when process does not exist", async () => {
    mocked.ensureProcessAnalysisRunning.mockResolvedValue(null);

    const response = await GET(new Request("http://localhost/api/process/missing"), {
      params: Promise.resolve({ id: "missing" }),
    });
    expect(response.status).toBe(404);
    const body = (await response.json()) as { error: string };
    expect(body.error).toContain("not found");
  });

  it("returns process payload and uses resume helper", async () => {
    mocked.ensureProcessAnalysisRunning.mockResolvedValue({
      note: "ok",
      analysis: { status: "processing", progress: 40 },
    });

    const response = await GET(new Request("http://localhost/api/process/p-1"), {
      params: Promise.resolve({ id: "p-1" }),
    });
    expect(response.status).toBe(200);
    const body = (await response.json()) as { note: string; analysis: { status: string } };
    expect(body.note).toBe("ok");
    expect(body.analysis.status).toBe("processing");
    expect(mocked.ensureProcessAnalysisRunning).toHaveBeenCalledWith("p-1", "user_123");
  });
});

describe("DELETE /api/process/:id", () => {
  beforeEach(() => {
    mocked.auth.mockReset();
    mocked.deleteProcessResult.mockReset();
    mocked.deleteGeneratedWorkflowDraft.mockReset();
    mocked.auth.mockResolvedValue({ userId: "user_123" });
  });

  it("returns 404 when delete target is missing", async () => {
    mocked.deleteProcessResult.mockResolvedValue(false);
    const response = await DELETE(new Request("http://localhost/api/process/missing"), {
      params: Promise.resolve({ id: "missing" }),
    });
    expect(response.status).toBe(404);
  });

  it("deletes process and generated workflow draft", async () => {
    mocked.deleteProcessResult.mockResolvedValue(true);
    mocked.deleteGeneratedWorkflowDraft.mockResolvedValue(undefined);

    const response = await DELETE(new Request("http://localhost/api/process/p-2"), {
      params: Promise.resolve({ id: "p-2" }),
    });
    expect(response.status).toBe(200);
    const body = (await response.json()) as { ok: boolean };
    expect(body.ok).toBe(true);
    expect(mocked.deleteGeneratedWorkflowDraft).toHaveBeenCalledWith("p-2");
    expect(mocked.deleteProcessResult).toHaveBeenCalledWith("p-2", "user_123");
  });
});
