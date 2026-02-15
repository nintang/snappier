import {
  activitiesFromRawEvents,
  buildTraceFromLegacyActivities,
  listProcessResults,
  normalizeActivities,
  normalizeTraceV2,
  patchProcessAiSteps,
  saveProcessResult,
  saveProcessVideo,
  type ProcessPayload,
} from "@/lib/process-store";
import {
  buildWorkflowSteps,
  getActionCount,
  inferSourceLabel,
  inferWorkflowName,
} from "@/lib/process-presenter";
import { summarizeWorkflow } from "@/lib/workflow-summarizer";
import { randomUUID } from "crypto";
import { NextResponse } from "next/server";

type ProcessRequestBody = Partial<ProcessPayload> & {
  video?: {
    mimeType?: string;
    base64?: string;
  } | null;
};

function normalizeLimit(raw: string | null) {
  const parsed = Number(raw ?? "");
  if (!Number.isFinite(parsed)) return 20;
  return Math.min(200, Math.max(1, Math.trunc(parsed)));
}

function summarizeProcess(id: string, payload: ProcessPayload) {
  const actionCount = getActionCount(payload);
  const hasVideo = Boolean(payload.video);
  const status: "succeeded" | "failed" | "cancelled" =
    actionCount > 0 ? "succeeded" : hasVideo ? "cancelled" : "failed";

  return {
    id,
    startedAt: payload.startedAt,
    completedAt: payload.completedAt,
    note: payload.note,
    hasVideo,
    actionCount,
    sessionId: payload.trace?.sessionId ?? null,
    workflow: inferWorkflowName(payload, `Recording ${id.slice(0, 8)}`),
    source: inferSourceLabel(payload),
    status,
    stepPreview: buildWorkflowSteps(payload, 6).map((step) => step.description),
  };
}

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const limit = normalizeLimit(searchParams.get("limit"));
  const records = await listProcessResults(limit);

  return NextResponse.json({
    processes: records.map(({ id, payload }) => summarizeProcess(id, payload)),
  });
}

export async function POST(request: Request) {
  const body = (await request.json()) as ProcessRequestBody;

  if (!body.note || !body.startedAt || !body.completedAt) {
    return NextResponse.json(
      { error: "Missing required fields" },
      { status: 400 }
    );
  }

  const sourceTabId =
    typeof body.sourceTabId === "number" && Number.isFinite(body.sourceTabId)
      ? Math.trunc(body.sourceTabId)
      : null;

  let activities = normalizeActivities(body.activities);

  let trace = normalizeTraceV2(body.trace, {
    startedAt: body.startedAt,
    completedAt: body.completedAt,
    defaultTabId: sourceTabId ?? -1,
  });

  if (!trace && activities.length > 0) {
    trace = buildTraceFromLegacyActivities(activities, {
      startedAt: body.startedAt,
      completedAt: body.completedAt,
      defaultTabId: sourceTabId ?? -1,
    });
  }

  if (trace && activities.length === 0) {
    activities = activitiesFromRawEvents(trace.rawEvents);
  }

  const processId = randomUUID();
  await saveProcessResult(processId, {
    note: body.note,
    startedAt: body.startedAt,
    completedAt: body.completedAt,
    sourceTabId,
    video: null,
    activities,
    trace,
    aiSteps: null,
    transcript: null,
  });

  if (body.video?.mimeType && typeof body.video.base64 === "string" && body.video.base64.trim()) {
    const videoSaved = await saveProcessVideo(processId, {
      mimeType: body.video.mimeType,
      bytes: new Uint8Array(Buffer.from(body.video.base64, "base64")),
    });
    if (!videoSaved) {
      return NextResponse.json({ error: "Failed to store video" }, { status: 500 });
    }
  }

  const savedPayload: ProcessPayload = {
    note: body.note,
    startedAt: body.startedAt,
    completedAt: body.completedAt,
    sourceTabId,
    video: null,
    activities,
    trace,
    aiSteps: null,
    transcript: null,
  };

  // Fire-and-forget: summarize with LLM in background
  summarizeWorkflow(savedPayload)
    .then((aiSteps) => {
      if (aiSteps.length > 0) {
        return patchProcessAiSteps(processId, aiSteps);
      }
    })
    .catch(() => {
      // Graceful degradation — UI falls back to heuristic steps
    });

  return NextResponse.json({ processId });
}
