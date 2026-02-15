import {
  getProcessResult,
  getProcessVideoData,
  isRunningAnalysisStatus,
  patchProcessAiSteps,
  patchProcessAnalysis,
  updateProcessResult,
  type ProcessAnalysisStatus,
  type ProcessPayload,
} from "@/lib/process-store";
import { analyzeVideoWithGemini, mapVideoStepsToAiWorkflowSteps } from "@/lib/video-understanding";

const runningAnalysisJobs = new Map<string, Promise<void>>();

function getAnalysisJobKey(processId: string, ownerId?: string) {
  return `${ownerId ?? "global"}:${processId}`;
}

type TriggerReason =
  | "started"
  | "already_running"
  | "already_completed"
  | "not_available"
  | "not_found";

export type TriggerProcessAnalysisResult = {
  started: boolean;
  process: ProcessPayload | null;
  reason: TriggerReason;
};

function analysisStatusFromStage(stage: "uploading" | "processing" | "generating"): ProcessAnalysisStatus {
  if (stage === "uploading") return "uploading";
  if (stage === "processing") return "processing";
  return "generating";
}

async function runProcessAnalysisJob(
  processId: string,
  attempt: number,
  prompt?: string,
  ownerId?: string
) {
  try {
    const payload = await getProcessResult(processId, ownerId);
    if (!payload) return;
    if (!payload.video) {
      await patchProcessAnalysis(processId, {
        status: "not_available",
        progress: 0,
        message: "No video available for Gemini analysis.",
        error: null,
        attempt,
      }, ownerId);
      return;
    }

    const video = await getProcessVideoData(processId, ownerId);
    if (!video) {
      await patchProcessAnalysis(processId, {
        status: "failed",
        message: "Video file could not be loaded for Gemini analysis.",
        error: "Missing recording bytes.",
        attempt,
      }, ownerId);
      return;
    }

    const fileName = payload.video.fileName || `${processId}.webm`;
    const videoFile = new File([video.bytes], fileName, {
      type: video.mimeType || payload.video.mimeType || "video/webm",
    });

    const analysis = await analyzeVideoWithGemini({
      videoFile,
      prompt,
      onProgress: async (progress) => {
        await patchProcessAnalysis(processId, {
          status: analysisStatusFromStage(progress.stage),
          progress: progress.progress,
          message: progress.message,
          error: null,
          attempt,
        }, ownerId);
      },
    });

    const mappedSteps = mapVideoStepsToAiWorkflowSteps(analysis.steps);
    if (mappedSteps.length === 0) {
      throw new Error("Gemini returned no actionable steps.");
    }

    await patchProcessAiSteps(processId, mappedSteps, {
      analysis: {
        status: "completed",
        progress: 100,
        message: `Analysis complete: ${mappedSteps.length} step${mappedSteps.length === 1 ? "" : "s"} detected.`,
        error: null,
        model: analysis.model,
        attempt,
      },
    }, ownerId);
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Gemini analysis failed.";
    await patchProcessAnalysis(processId, {
      status: "failed",
      message: "Gemini analysis failed. Retry to try again.",
      error: message,
      attempt,
    }, ownerId);
  }
}

export async function triggerProcessAnalysis(
  processId: string,
  options?: { force?: boolean; prompt?: string; resumeRunning?: boolean },
  ownerId?: string
): Promise<TriggerProcessAnalysisResult> {
  const force = Boolean(options?.force);
  const resumeRunning = Boolean(options?.resumeRunning);
  const jobKey = getAnalysisJobKey(processId, ownerId);

  if (runningAnalysisJobs.has(jobKey)) {
    const process = await getProcessResult(processId, ownerId);
    return {
      started: false,
      process,
      reason: "already_running",
    };
  }

  let shouldStart = false;
  let reason: TriggerReason = "not_found";
  let attempt = 0;

  const updated = await updateProcessResult(processId, (current) => {
    if (!current.video) {
      reason = "not_available";
      return {
        ...current,
        analysis: {
          ...current.analysis,
          status: "not_available",
          progress: 0,
          message: "No video available for Gemini analysis.",
          error: null,
          updatedAt: new Date().toISOString(),
        },
      };
    }

    const hasAiSteps = Boolean(current.aiSteps && current.aiSteps.length > 0);
    if (hasAiSteps && !force) {
      reason = "already_completed";
      return {
        ...current,
        analysis: {
          ...current.analysis,
          status: "completed",
          progress: 100,
          message:
            current.analysis.message || "Analysis completed.",
          error: null,
          updatedAt: new Date().toISOString(),
        },
      };
    }

    const status = current.analysis.status;
    if (
      isRunningAnalysisStatus(status) &&
      !force &&
      !resumeRunning
    ) {
      reason = "already_running";
      return current;
    }

    const nextAttempt = Math.max(0, current.analysis.attempt) + 1;
    shouldStart = true;
    reason = "started";
    attempt = nextAttempt;

    return {
      ...current,
      analysis: {
        ...current.analysis,
        status: "queued",
        progress: 5,
        message: "Queued Gemini analysis.",
        error: null,
        startedAt: new Date().toISOString(),
        completedAt: null,
        updatedAt: new Date().toISOString(),
        attempt: nextAttempt,
      },
    };
  }, ownerId);

  if (!updated) {
    return {
      started: false,
      process: null,
      reason: "not_found",
    };
  }

  if (!shouldStart) {
    return {
      started: false,
      process: updated,
      reason,
    };
  }

  const job = runProcessAnalysisJob(processId, attempt, options?.prompt, ownerId)
    .finally(() => {
      runningAnalysisJobs.delete(jobKey);
    });
  runningAnalysisJobs.set(jobKey, job);

  return {
    started: true,
    process: updated,
    reason: "started",
  };
}

export async function ensureProcessAnalysisRunning(processId: string, ownerId?: string) {
  const jobKey = getAnalysisJobKey(processId, ownerId);
  const process = await getProcessResult(processId, ownerId);
  if (!process) return null;
  if (!isRunningAnalysisStatus(process.analysis.status)) return process;
  if (runningAnalysisJobs.has(jobKey)) return process;

  const resumed = await triggerProcessAnalysis(processId, { resumeRunning: true }, ownerId);
  return resumed.process;
}
