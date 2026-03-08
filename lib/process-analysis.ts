import {
  getProcessResult,
  getProcessVideoData,
  isRunningAnalysisStatus,
  patchProcessAiSteps,
  patchProcessAnalysis,
  patchProcessTranscript,
  updateProcessResult,
  type ProcessAnalysisStatus,
  type ProcessPayload,
} from "@/lib/process-store";
import { transcribeWithWhisper } from "@/lib/transcription";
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
    const bytes = new Uint8Array(video.bytes);
    const videoFile = new File([bytes], fileName, {
      type: video.mimeType || payload.video.mimeType || "video/webm",
    });

    // Run transcription in parallel with Gemini. When ready, patch immediately so the
    // transcript appears in the UI before analysis completes (client polls during analysis).
    const transcriptPromise = transcribeWithWhisper({
      bytes,
      mimeType: video.mimeType || payload.video.mimeType,
      fileName: payload.video.fileName || fileName,
    }).then(
      (t) => t,
      (err) => {
        console.warn("[process-analysis] Transcription skipped:", err instanceof Error ? err.message : err);
        return null;
      }
    );

    // Fire-and-forget: patch transcript as soon as it's ready so client can show it early
    void transcriptPromise.then((t) => {
      if (t) void patchProcessTranscript(processId, t, ownerId);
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

    const transcript = await transcriptPromise;

    await patchProcessAiSteps(processId, mappedSteps, {
      analysis: {
        status: "completed",
        progress: 100,
        message: `Analysis complete: ${mappedSteps.length} step${mappedSteps.length === 1 ? "" : "s"} detected.`,
        error: null,
        model: analysis.model,
        attempt,
      },
      transcript: transcript ?? undefined,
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

const runningTranscriptionJobs = new Set<string>();

/**
 * Runs transcription only (no Gemini). Use for processes that have video and completed
 * analysis but no transcript (e.g. older recordings). Patches transcript when ready.
 */
export async function runTranscriptionOnlyIfNeeded(
  processId: string,
  ownerId?: string
): Promise<void> {
  const key = `${ownerId ?? "global"}:${processId}`;
  if (runningTranscriptionJobs.has(key)) return;

  const payload = await getProcessResult(processId, ownerId);
  if (!payload?.video) return;
  if (isRunningAnalysisStatus(payload.analysis?.status)) return;
  const hasTranscript = payload.transcript && (payload.transcript.fullText || (payload.transcript.segments?.length ?? 0) > 0);
  if (hasTranscript) return;

  runningTranscriptionJobs.add(key);
  try {
    const video = await getProcessVideoData(processId, ownerId);
    if (!video) return;
    const bytes = new Uint8Array(video.bytes);
    const transcript = await transcribeWithWhisper({
      bytes,
      mimeType: video.mimeType,
      fileName: payload.video!.fileName || `${processId}.webm`,
    });
    if (transcript) await patchProcessTranscript(processId, transcript, ownerId);
  } catch (err) {
    console.warn("[process-analysis] Transcription-only skipped:", err instanceof Error ? err.message : err);
  } finally {
    runningTranscriptionJobs.delete(key);
  }
}

export async function ensureProcessAnalysisRunning(processId: string, ownerId?: string) {
  const jobKey = getAnalysisJobKey(processId, ownerId);
  const process = await getProcessResult(processId, ownerId);
  if (!process) return null;
  if (!isRunningAnalysisStatus(process.analysis.status)) {
    void runTranscriptionOnlyIfNeeded(processId, ownerId);
    return process;
  }
  if (runningAnalysisJobs.has(jobKey)) return process;

  const resumed = await triggerProcessAnalysis(processId, { resumeRunning: true }, ownerId);
  return resumed.process;
}
