import { describe, expect, it, vi } from "vitest";

const mocked = vi.hoisted(() => ({
  analyzeVideoWithGemini: vi.fn(),
  mapVideoStepsToAiWorkflowSteps: vi.fn(),
}));

vi.mock("@/lib/video-understanding", () => {
  return {
    analyzeVideoWithGemini: mocked.analyzeVideoWithGemini,
    mapVideoStepsToAiWorkflowSteps: mocked.mapVideoStepsToAiWorkflowSteps,
  };
});

import {
  createDefaultProcessAnalysisState,
  deleteProcessResult,
  getProcessResult,
  patchProcessAnalysis,
  saveProcessResult,
  saveProcessVideo,
  type ProcessPayload,
} from "@/lib/process-store";
import {
  ensureProcessAnalysisRunning,
  triggerProcessAnalysis,
} from "@/lib/process-analysis";

function buildBasePayload(): ProcessPayload {
  return {
    sourceTabId: 1,
    startedAt: "2026-02-15T00:00:00.000Z",
    completedAt: "2026-02-15T00:00:05.000Z",
    note: "analysis-test",
    video: null,
    activities: [],
    trace: null,
    aiSteps: null,
    analysis: createDefaultProcessAnalysisState({
      hasVideo: true,
      hasAiSteps: false,
    }),
  };
}

async function waitForTerminalAnalysis(processId: string, timeoutMs = 3000) {
  const started = Date.now();
  while (Date.now() - started <= timeoutMs) {
    const payload = await getProcessResult(processId);
    if (!payload) return null;
    const status = payload.analysis.status;
    if (status === "completed" || status === "failed" || status === "not_available") {
      return payload;
    }
    await new Promise((resolve) => setTimeout(resolve, 30));
  }
  return getProcessResult(processId);
}

describe("process-analysis orchestrator", () => {
  it("completes analysis and persists ai steps", async () => {
    const processId = `analysis-success-${Date.now()}-${Math.random().toString(16).slice(2)}`;
    mocked.analyzeVideoWithGemini.mockReset();
    mocked.mapVideoStepsToAiWorkflowSteps.mockReset();

    mocked.analyzeVideoWithGemini.mockResolvedValue({
      model: "gemini-test",
      rawText: "[]",
      steps: [{ title: "Step 1" }],
    });
    mocked.mapVideoStepsToAiWorkflowSteps.mockReturnValue([
      {
        kind: "Click",
        title: "Open",
        description: "Click open",
        startMs: 0,
        endMs: 1000,
      },
    ]);

    await saveProcessResult(processId, buildBasePayload());
    await saveProcessVideo(processId, {
      mimeType: "video/webm",
      bytes: new Uint8Array([1, 2, 3]),
    });

    const start = await triggerProcessAnalysis(processId);
    expect(start.started).toBe(true);

    const finalPayload = await waitForTerminalAnalysis(processId);
    expect(finalPayload?.analysis.status).toBe("completed");
    expect(finalPayload?.analysis.progress).toBe(100);
    expect(finalPayload?.analysis.model).toBe("gemini-test");
    expect(finalPayload?.aiSteps?.length).toBe(1);

    await deleteProcessResult(processId);
  });

  it("marks analysis as failed when Gemini throws", async () => {
    const processId = `analysis-fail-${Date.now()}-${Math.random().toString(16).slice(2)}`;
    mocked.analyzeVideoWithGemini.mockReset();
    mocked.mapVideoStepsToAiWorkflowSteps.mockReset();
    mocked.analyzeVideoWithGemini.mockRejectedValue(new Error("Gemini exploded"));
    mocked.mapVideoStepsToAiWorkflowSteps.mockReturnValue([]);

    await saveProcessResult(processId, buildBasePayload());
    await saveProcessVideo(processId, {
      mimeType: "video/webm",
      bytes: new Uint8Array([9, 9, 9]),
    });

    const start = await triggerProcessAnalysis(processId);
    expect(start.started).toBe(true);

    const finalPayload = await waitForTerminalAnalysis(processId);
    expect(finalPayload?.analysis.status).toBe("failed");
    expect(finalPayload?.analysis.error).toContain("Gemini exploded");

    await deleteProcessResult(processId);
  });

  it("resumes queued/running jobs through ensureProcessAnalysisRunning", async () => {
    const processId = `analysis-resume-${Date.now()}-${Math.random().toString(16).slice(2)}`;
    mocked.analyzeVideoWithGemini.mockReset();
    mocked.mapVideoStepsToAiWorkflowSteps.mockReset();

    mocked.analyzeVideoWithGemini.mockResolvedValue({
      model: "gemini-test",
      rawText: "[]",
      steps: [{ title: "Step 1" }],
    });
    mocked.mapVideoStepsToAiWorkflowSteps.mockReturnValue([
      {
        kind: "Navigate",
        title: "Open page",
        description: "Navigate to app",
        startMs: 0,
        endMs: 1000,
      },
    ]);

    await saveProcessResult(processId, buildBasePayload());
    await saveProcessVideo(processId, {
      mimeType: "video/webm",
      bytes: new Uint8Array([4, 4, 4]),
    });
    await patchProcessAnalysis(processId, {
      status: "queued",
      progress: 5,
      message: "Queued Gemini analysis.",
      error: null,
      attempt: 1,
    });

    await ensureProcessAnalysisRunning(processId);
    const finalPayload = await waitForTerminalAnalysis(processId);
    expect(finalPayload?.analysis.status).toBe("completed");
    expect(finalPayload?.aiSteps?.length).toBeGreaterThan(0);

    await deleteProcessResult(processId);
  });

  it("deduplicates concurrent start calls", async () => {
    const processId = `analysis-dedupe-${Date.now()}-${Math.random().toString(16).slice(2)}`;
    mocked.analyzeVideoWithGemini.mockReset();
    mocked.mapVideoStepsToAiWorkflowSteps.mockReset();

    let release: (() => void) | null = null;
    mocked.analyzeVideoWithGemini.mockImplementation(
      () =>
        new Promise((resolve) => {
          release = () =>
            resolve({
              model: "gemini-test",
              rawText: "[]",
              steps: [{ title: "Step 1" }],
            });
        })
    );
    mocked.mapVideoStepsToAiWorkflowSteps.mockReturnValue([
      {
        kind: "Click",
        title: "Open",
        description: "Click open",
      },
    ]);

    await saveProcessResult(processId, buildBasePayload());
    await saveProcessVideo(processId, {
      mimeType: "video/webm",
      bytes: new Uint8Array([7, 7, 7]),
    });

    const first = await triggerProcessAnalysis(processId);
    const second = await triggerProcessAnalysis(processId);
    expect(first.started).toBe(true);
    expect(second.started).toBe(false);
    expect(second.reason).toBe("already_running");

    await vi.waitFor(() => {
      expect(mocked.analyzeVideoWithGemini).toHaveBeenCalledTimes(1);
      expect(release).not.toBeNull();
    });
    (release as (() => void) | null)?.();
    const finalPayload = await waitForTerminalAnalysis(processId);
    expect(finalPayload?.analysis.status).toBe("completed");

    await deleteProcessResult(processId);
  });

  it("retries a failed run when force=true", async () => {
    const processId = `analysis-retry-${Date.now()}-${Math.random().toString(16).slice(2)}`;
    mocked.analyzeVideoWithGemini.mockReset();
    mocked.mapVideoStepsToAiWorkflowSteps.mockReset();
    mocked.analyzeVideoWithGemini.mockResolvedValue({
      model: "gemini-test",
      rawText: "[]",
      steps: [{ title: "Step 1" }],
    });
    mocked.mapVideoStepsToAiWorkflowSteps.mockReturnValue([
      {
        kind: "Type",
        title: "Enter text",
        description: "Type value",
      },
    ]);

    await saveProcessResult(processId, buildBasePayload());
    await saveProcessVideo(processId, {
      mimeType: "video/webm",
      bytes: new Uint8Array([8, 8, 8]),
    });
    await patchProcessAnalysis(processId, {
      status: "failed",
      progress: 100,
      message: "Failed",
      error: "Old failure",
      attempt: 1,
    });

    const retried = await triggerProcessAnalysis(processId, { force: true });
    expect(retried.started).toBe(true);

    const finalPayload = await waitForTerminalAnalysis(processId);
    expect(finalPayload?.analysis.status).toBe("completed");
    expect(finalPayload?.analysis.attempt).toBeGreaterThanOrEqual(2);

    await deleteProcessResult(processId);
  });
});
