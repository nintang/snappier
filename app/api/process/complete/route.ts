import {
  activitiesFromRawEvents,
  buildTraceFromLegacyActivities,
  normalizeActivities,
  normalizeTraceV2,
  patchProcessAiSteps,
  saveProcessResult,
  saveProcessVideo,
  type ProcessPayload,
} from "@/lib/process-store";
import { summarizeWorkflow } from "@/lib/workflow-summarizer";
import { randomUUID } from "crypto";
import { NextResponse } from "next/server";

function parseJsonValue(input: string): unknown {
  try {
    return JSON.parse(input);
  } catch {
    return null;
  }
}

export async function POST(request: Request) {
  const formData = await request.formData();
  const videoFile = formData.get("video");
  const startedAt = String(formData.get("startedAt") || "");
  const completedAt = String(formData.get("completedAt") || "");
  const note = String(formData.get("note") || "Browser recording completed from extension");
  const sourceTabRaw = String(formData.get("sourceTabId") || "");
  const rawActivities = formData.get("activities");
  const rawTrace = formData.get("trace");

  if (!(videoFile instanceof File) || !startedAt || !completedAt) {
    return NextResponse.json({ error: "Missing required fields" }, { status: 400 });
  }

  const sourceTabTrimmed = sourceTabRaw.trim();
  const sourceTabNumeric = sourceTabTrimmed ? Number(sourceTabTrimmed) : Number.NaN;
  const sourceTabId = Number.isFinite(sourceTabNumeric) ? sourceTabNumeric : null;

  let activities =
    typeof rawActivities === "string" && rawActivities.trim()
      ? normalizeActivities(parseJsonValue(rawActivities))
      : [];

  let trace =
    typeof rawTrace === "string" && rawTrace.trim()
      ? normalizeTraceV2(parseJsonValue(rawTrace), {
          startedAt,
          completedAt,
          defaultTabId: sourceTabId ?? -1,
        })
      : null;

  if (!trace && activities.length > 0) {
    trace = buildTraceFromLegacyActivities(activities, {
      startedAt,
      completedAt,
      defaultTabId: sourceTabId ?? -1,
    });
  }

  if (trace && activities.length === 0) {
    activities = activitiesFromRawEvents(trace.rawEvents);
  }

  const processId = randomUUID();
  const savedPayload: ProcessPayload = {
    sourceTabId,
    startedAt,
    completedAt,
    note,
    video: null,
    activities,
    trace,
    aiSteps: null,
  };
  await saveProcessResult(processId, savedPayload);

  const videoSaved = await saveProcessVideo(processId, {
    mimeType: videoFile.type || "video/webm",
    bytes: new Uint8Array(await videoFile.arrayBuffer()),
  });
  if (!videoSaved) {
    return NextResponse.json({ error: "Failed to store video" }, { status: 500 });
  }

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
