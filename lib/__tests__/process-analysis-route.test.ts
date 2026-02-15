import { beforeEach, describe, expect, it, vi } from "vitest";

const mocked = vi.hoisted(() => ({
  auth: vi.fn(),
  triggerProcessAnalysis: vi.fn(),
}));

vi.mock("@clerk/nextjs/server", () => {
  return {
    auth: mocked.auth,
  };
});

vi.mock("@/lib/process-analysis", () => {
  return {
    triggerProcessAnalysis: mocked.triggerProcessAnalysis,
  };
});

import { POST } from "@/app/api/process/[id]/analysis/route";

const baseAnalysis = {
  status: "queued",
  progress: 5,
  message: "Queued",
  error: null,
  model: null,
  startedAt: "2026-02-15T00:00:00.000Z",
  completedAt: null,
  updatedAt: "2026-02-15T00:00:00.000Z",
  attempt: 1,
} as const;

describe("POST /api/process/:id/analysis", () => {
  beforeEach(() => {
    mocked.auth.mockReset();
    mocked.triggerProcessAnalysis.mockReset();
    mocked.auth.mockResolvedValue({ userId: "user_123" });
  });

  it("returns 404 when process is missing", async () => {
    mocked.triggerProcessAnalysis.mockResolvedValue({
      started: false,
      process: null,
      reason: "not_found",
    });

    const request = new Request("http://localhost/api/process/x/analysis", {
      method: "POST",
    });
    const response = await POST(request, {
      params: Promise.resolve({ id: "missing" }),
    });

    expect(response.status).toBe(404);
    const body = (await response.json()) as { error: string };
    expect(body.error).toContain("not found");
  });

  it("returns 400 when no video is available", async () => {
    mocked.triggerProcessAnalysis.mockResolvedValue({
      started: false,
      reason: "not_available",
      process: { analysis: { ...baseAnalysis, status: "not_available", progress: 0 } },
    });

    const request = new Request("http://localhost/api/process/x/analysis", {
      method: "POST",
    });
    const response = await POST(request, {
      params: Promise.resolve({ id: "no-video" }),
    });

    expect(response.status).toBe(400);
    const body = (await response.json()) as { error: string; analysis: { status: string } };
    expect(body.error).toContain("No video available");
    expect(body.analysis.status).toBe("not_available");
  });

  it("returns success payload for idempotent starts", async () => {
    mocked.triggerProcessAnalysis.mockResolvedValue({
      started: false,
      reason: "already_running",
      process: { analysis: baseAnalysis },
    });

    const request = new Request("http://localhost/api/process/x/analysis", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ force: true }),
    });
    const response = await POST(request, {
      params: Promise.resolve({ id: "p-1" }),
    });

    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      ok: boolean;
      started: boolean;
      reason: string;
      analysis: { status: string };
    };
    expect(body.ok).toBe(true);
    expect(body.started).toBe(false);
    expect(body.reason).toBe("already_running");
    expect(body.analysis.status).toBe("queued");
    expect(mocked.triggerProcessAnalysis).toHaveBeenCalledWith("p-1", {
      force: true,
      prompt: undefined,
    }, "user_123");
  });
});
